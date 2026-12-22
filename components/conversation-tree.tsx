"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { BookOpenTextIcon, CircleHelpIcon, CornerDownLeftIcon, DumbbellIcon, EyeIcon, GitBranchIcon, LoaderCircleIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { ChatBranch } from "@/src/core";
import { PluginSessionContextActions } from "@/components/plugin-chrome";
import { MenuShell } from "@/components/menu-shell";
import { MessageResponse } from "@/components/ai-elements/message";
import { ReplyAnnotations, type ReplyAnnotationValue } from "@/components/reply-annotations";
import { BranchCreateDialog } from "@/components/branch-create-dialog";

interface TreeMessage { id: string; role: "user" | "assistant" | "toolResult" | "custom"; customType?: string; text: string }
export interface SessionSnapshot {
	id: string;
	title: string;
	createdAt: string;
	branch?: Pick<ChatBranch, "parentChatId" | "rootChatId" | "sourceMessageId" | "kind" | "createdAt">;
	hasPlan: boolean;
	messages: TreeMessage[];
}
export interface TreeResponse {
	rootId: string;
	sessions: SessionSnapshot[];
	annotations?: Record<string, Record<string, ReplyAnnotationValue>>;
}
export type TreeOrientation = "right" | "down";
export interface TurnNode {
	id: string;
	sessionId: string;
	messageId: string | null;
	title: string;
	answer: string;
	branchKind: ChatBranch["kind"] | null;
	branchPath: string;
	branchStart: boolean;
	hasPlan: boolean;
	pending: boolean;
	messageIds: string[];
	replyMessageIds: string[];
	messageIndex: number;
	parentId: string | null;
	continuation: boolean;
	depth: number;
	hasChildren: boolean;
	width: number;
	height: number;
	x: number;
	y: number;
}

const CARD_WIDTH = 278;
const CARD_HEIGHT = 150;
const COLUMN_GAP = 92;
const ROW_GAP = 48;
const TREE_ORIENTATION_KEY = "lh.conversation-tree-orientation";
const TREE_SCALE_KEY = "lh.conversation-tree-scale";
const TREE_CAMERA_KEY = "lh.conversation-tree-camera";
const TREE_NODE_SIZES_KEY = "lh.conversation-tree-node-sizes";
const MIN_NODE_WIDTH = 220;
const MIN_NODE_HEIGHT = 120;
const MAX_NODE_WIDTH = 720;
const MAX_NODE_HEIGHT = 560;
type TreeNodeSize = { width: number; height: number };

function messageText(message: TreeMessage): string {
	return message.text.trim();
}

export function conversationTreeNodeColor(node: TurnNode): string {
	if (node.branchKind === "practice") return "#3b82f6";
	if (node.branchKind === "explanation" && !node.hasPlan) return "#2f7b58";
	return "var(--foreground)";
}

export function conversationTreeNodeLabel(node: Pick<TurnNode, "depth" | "branchPath" | "title">): string {
	return `${node.depth + 1}-${node.branchPath ? `分支${node.branchPath}-` : ""}${node.title}`;
}

function isLearnerTurn(message: TreeMessage): boolean {
	return message.role === "user" || (message.role === "custom" && message.customType === "practice-thinking");
}

export function buildConversationTree(
	response: TreeResponse,
	expandedPracticeBranches: ReadonlySet<string> = new Set(),
	orientation: TreeOrientation = "right",
	nodeScale = 1,
	nodeSizes: Readonly<Record<string, TreeNodeSize>> = {},
): { nodes: TurnNode[]; width: number; height: number } {
	const columnGap = COLUMN_GAP * nodeScale;
	const rowGap = ROW_GAP * nodeScale;
	const sizeFor = (id: string): TreeNodeSize => {
		const saved = nodeSizes[id];
		return {
			width: Math.min(MAX_NODE_WIDTH, Math.max(MIN_NODE_WIDTH, saved?.width ?? CARD_WIDTH * nodeScale)),
			height: Math.min(MAX_NODE_HEIGHT, Math.max(MIN_NODE_HEIGHT, saved?.height ?? CARD_HEIGHT * nodeScale)),
		};
	};
	const sessions = new Map(response.sessions.map(session => [session.id, session]));
	const children = new Map<string, SessionSnapshot[]>();
	for (const session of response.sessions) {
		const parentId = session.branch?.parentChatId;
		if (!parentId) continue;
		const list = children.get(parentId) ?? [];
		list.push(session);
		children.set(parentId, list);
	}
	for (const list of children.values()) list.sort((a, b) => (a.branch?.createdAt ?? "").localeCompare(b.branch?.createdAt ?? ""));

	const root = sessions.get(response.rootId) ?? response.sessions.find(session => !session.branch);
	if (!root) return { nodes: [], width: 0, height: 0 };

	const nodes = new Map<string, TurnNode>();
	const childIds = new Map<string, string[]>();
	const turnsBySession = new Map<string, TurnNode[]>();
	const orderedSessionIds: string[] = [];
	const branchColumnBySession = new Map<string, number>();

	const addEdge = (parentId: string | null, child: TurnNode) => {
		if (!parentId) return;
		const list = childIds.get(parentId) ?? [];
		list.push(child.id);
		childIds.set(parentId, list);
	};

	const makeTurns = (session: SessionSnapshot, parent: SessionSnapshot | undefined, branchPath: string): TurnNode[] => {
		const inheritedIds = new Set(parent?.messages.map(message => message.id) ?? []);
		const own = session.messages.map((message, index) => ({ message, index }))
			.filter(({ message }) => !session.branch || !inheritedIds.has(message.id));
		const turns: TurnNode[] = [];
		for (const entry of own) {
			const { message, index } = entry;
			if (isLearnerTurn(message)) {
				const title = messageText(message) || (message.role === "custom" ? "我的作答" : "继续提问");
				const id = `${session.id}:${message.id || index}`;
				const size = sizeFor(id);
				const turn: TurnNode = {
					id,
					sessionId: session.id,
					messageId: message.id || null,
					title,
					answer: "",
					branchKind: session.branch?.kind ?? null,
					branchPath,
					branchStart: !!session.branch && turns.length === 0,
					hasPlan: session.hasPlan,
					pending: false,
					messageIds: message.id ? [message.id] : [],
					replyMessageIds: [],
					messageIndex: index,
					parentId: null,
					continuation: true,
					depth: 0,
					hasChildren: false,
					...size,
					x: 0,
					y: 0,
				};
				turns.push(turn);
				nodes.set(turn.id, turn);
				continue;
			}
			const active = turns.at(-1);
			if (!active) continue;
			if (message.id) active.messageIds.push(message.id);
			if (message.role === "assistant" || message.role === "custom") {
				const text = messageText(message);
				if (text) active.answer = [active.answer, text].filter(Boolean).join("\n\n");
				if (message.role === "assistant" && message.id) active.replyMessageIds.push(message.id);
			}
		}
		return turns;
	};

	const locateSource = (turns: TurnNode[]): string | null => turns.at(-1)?.id ?? null;
	const resolveSource = (childSession: SessionSnapshot, parentSession: SessionSnapshot, parentTurns: TurnNode[]): string | null => {
		const sourceId = childSession.branch?.sourceMessageId;
		if (sourceId) {
			const exact = parentTurns.find(turn => turn.messageIds.includes(sourceId));
			if (exact) return exact.id;
			const inherited = [...nodes.values()].find(turn => turn.messageIds.includes(sourceId));
			if (inherited) return inherited.id;
			const sourceIndex = parentSession.messages.findIndex(message => message.id === sourceId);
			if (sourceIndex >= 0) {
				const previous = [...parentTurns].reverse().find(turn => turn.messageIndex <= sourceIndex);
				if (previous) return previous.id;
			}
		}
		return locateSource(parentTurns);
	};

	let nextBranchColumn = 1;
	const buildSession = (
		session: SessionSnapshot,
		parent: SessionSnapshot | undefined,
		sourceTurnId: string | null,
		branchPath: string,
		branchColumn: number,
	) => {
		orderedSessionIds.push(session.id);
		branchColumnBySession.set(session.id, branchColumn);
		const turns = makeTurns(session, parent, branchPath);
		turnsBySession.set(session.id, turns);
		if (turns.length === 0) {
			const id = `${session.id}:empty`;
			const pending: TurnNode = {
				id, sessionId: session.id, messageId: null,
				title: session.branch ? "在这个分支里提问" : "从这里开始学习",
				answer: "", branchKind: session.branch?.kind ?? null, branchPath,
				branchStart: !!session.branch, hasPlan: session.hasPlan, pending: true,
				messageIds: [], replyMessageIds: [], messageIndex: -1, parentId: sourceTurnId,
				continuation: !session.branch, depth: 0, hasChildren: false, ...sizeFor(id), x: 0, y: 0,
			};
			nodes.set(pending.id, pending);
			turns.push(pending);
			addEdge(sourceTurnId, pending);
		}
		for (let index = 0; index < turns.length; index++) {
			const turn = turns[index]!;
			if (index > 0) {
				turn.parentId = turns[index - 1]!.id;
				turn.continuation = true;
				addEdge(turn.parentId, turn);
			} else if (session.branch) {
				turn.parentId = sourceTurnId;
				turn.continuation = false;
				addEdge(sourceTurnId, turn);
			}
		}
		for (const [index, child] of (children.get(session.id) ?? []).entries()) {
			const childSource = resolveSource(child, session, turns);
			const childPath = branchPath ? `${branchPath}.${index + 1}` : String(index + 1);
			buildSession(child, session, childSource, childPath, nextBranchColumn++);
		}
	};
	buildSession(root, undefined, null, "", 0);
	for (const [parentId, ids] of childIds) {
		const parent = nodes.get(parentId);
		if (parent) parent.hasChildren = ids.length > 0;
	}

	const sessionHeight = new Map(orderedSessionIds.map(sessionId => [sessionId, Math.max(CARD_HEIGHT * nodeScale, ...(turnsBySession.get(sessionId) ?? []).map(turn => turn.height))]));
	const sessionWidth = new Map(orderedSessionIds.map(sessionId => [sessionId, Math.max(CARD_WIDTH * nodeScale, ...(turnsBySession.get(sessionId) ?? []).map(turn => turn.width))]));
	const rowTopBySession = new Map<string, number>();
	let nextRowTop = 28;
	for (const sessionId of orderedSessionIds) {
		rowTopBySession.set(sessionId, nextRowTop);
		nextRowTop += (sessionHeight.get(sessionId) ?? CARD_HEIGHT) + rowGap;
	}
	const columnLeftByIndex = new Map<number, number>();
	let nextColumnLeft = 56;
	for (const sessionId of orderedSessionIds) {
		const column = branchColumnBySession.get(sessionId) ?? 0;
		if (columnLeftByIndex.has(column)) continue;
		columnLeftByIndex.set(column, nextColumnLeft);
		nextColumnLeft += (sessionWidth.get(sessionId) ?? CARD_WIDTH) + columnGap;
	}
	for (const sessionId of orderedSessionIds) {
		const turns = turnsBySession.get(sessionId) ?? [];
		let previous: TurnNode | undefined;
		for (const turn of turns) {
			const parent = turn.parentId ? nodes.get(turn.parentId) : undefined;
			turn.depth = parent ? parent.depth + 1 : 0;
			if (orientation === "right") {
				turn.x = parent ? parent.x + parent.width + columnGap : 56;
				if (previous && previous.sessionId === turn.sessionId) turn.x = previous.x + previous.width + columnGap;
				turn.y = (rowTopBySession.get(sessionId) ?? 28) + (sessionHeight.get(sessionId) ?? turn.height) / 2;
			} else {
				turn.x = columnLeftByIndex.get(branchColumnBySession.get(sessionId) ?? 0) ?? 56;
				turn.y = previous && previous.sessionId === turn.sessionId
					? previous.y + previous.height / 2 + rowGap + turn.height / 2
					: parent ? parent.y + parent.height / 2 + rowGap + turn.height / 2 : turn.height / 2 + 28;
			}
			previous = turn;
		}
	}

	const hidden = new Set<string>();
	for (const turns of turnsBySession.values()) {
		const first = turns[0];
		if (!first || !first.branchStart || first.branchKind !== "practice" || expandedPracticeBranches.has(first.id)) continue;
		for (const turn of turns.slice(1)) hidden.add(turn.id);
	}
	const visible = [...nodes.values()].filter(node => !hidden.has(node.id));
	return {
		nodes: visible,
		width: Math.max(900, ...visible.map(node => node.x + node.width + 56)),
		height: Math.max(430, ...visible.map(node => node.y + node.height / 2 + 56)),
	};
}

export function conversationTreeEdgePath(parent: TurnNode, node: TurnNode, orientation: TreeOrientation): string {
	if (orientation === "right") {
		const startX = parent.x + parent.width;
		const endX = node.x;
		if (parent.y === node.y) return `M ${startX} ${parent.y} H ${endX}`;
		return `M ${startX} ${parent.y} H ${Math.max(startX + 20, endX - 20)} V ${node.y} H ${endX}`;
	}
	if (node.x > parent.x) {
		const startX = parent.x + parent.width;
		const endX = node.x;
		return `M ${startX} ${parent.y} H ${Math.max(startX + 20, endX - 20)} V ${node.y} H ${endX}`;
	}
	const startX = parent.x + parent.width / 2;
	const startY = parent.y + parent.height / 2;
	const endX = node.x + node.width / 2;
	const endY = node.y - node.height / 2;
	if (startX === endX) return `M ${startX} ${startY} V ${endY}`;
	const middleY = Math.max(startY + 20, endY - 20);
	return `M ${startX} ${startY} V ${middleY} H ${endX} V ${endY}`;
}

export function conversationTreeNavigate(nodes: readonly TurnNode[], selectedNodeId: string, orientation: TreeOrientation, key: string): TurnNode | null {
	const current = nodes.find(node => node.id === selectedNodeId);
	if (!current) return null;
	const childAxis = orientation === "right" ? key === "ArrowLeft" || key === "ArrowRight" : key === "ArrowUp" || key === "ArrowDown";
	if (childAxis) {
		const towardChild = orientation === "right" ? key === "ArrowRight" : key === "ArrowDown";
		if (!towardChild) return current.parentId ? nodes.find(node => node.id === current.parentId) ?? null : null;
		const children = nodes.filter(node => node.parentId === current.id);
		const cross = (node: TurnNode) => orientation === "right" ? Math.abs(node.y - current.y) : Math.abs(node.x - current.x);
		return children.sort((a, b) => cross(a) - cross(b))[0] ?? null;
	}
	const step = orientation === "right" ? (key === "ArrowUp" ? -1 : 1) : (key === "ArrowLeft" ? -1 : 1);
	const siblings = nodes.filter(node => node.parentId === current.parentId).sort((a, b) => orientation === "right" ? a.y - b.y : a.x - b.x);
	const index = siblings.findIndex(node => node.id === current.id);
	return siblings[index + step] ?? null;
}

export function ConversationTree({
	chatId,
	selectedMessageId,
	treeKey,
	onSelect,
	onPrefetchSession,
	treeOnly = false,
	onShowConversation,
	onContinueLine,
	onSubmitQuestion,
	treeDraft = false,
	onAnnotationSaved,
}: {
	chatId: string;
	selectedMessageId?: string | null;
	treeKey: string;
	onSelect: (sessionId: string, messageId: string | null) => void;
	onPrefetchSession?: (sessionId: string, messageId: string | null) => void;
	treeOnly?: boolean;
	onShowConversation?: () => void;
	onContinueLine?: (sessionId: string) => void;
	onSubmitQuestion?: (text: string) => Promise<boolean>;
	treeDraft?: boolean;
	onAnnotationSaved?: (sessionId: string, messageId: string, value: ReplyAnnotationValue) => void;
}) {
	const [data, setData] = useState<TreeResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [expandedPracticeBranches, setExpandedPracticeBranches] = useState<Set<string>>(() => new Set());
	const [scale, setScale] = useState(0.78);
	const [nodeSizes, setNodeSizes] = useState<Record<string, TreeNodeSize>>({});
	const [offset, setOffset] = useState({ x: 24, y: 24 });
	const [orientation, setOrientation] = useState<TreeOrientation>("right");
	const [viewReady, setViewReady] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [contextSessionId, setContextSessionId] = useState<string | null>(null);
	const [branchNodeId, setBranchNodeId] = useState<string | null>(null);
	const [practiceSource, setPracticeSource] = useState<{ sessionId: string; messageId: string } | null>(null);
	const [annotationOpenNodeId, setAnnotationOpenNodeId] = useState<string | null>(null);
	const [branchingId, setBranchingId] = useState<string | null>(null);
	const [keyboardNodeId, setKeyboardNodeId] = useState<string | null>(null);
	const [draftSessionId, setDraftSessionId] = useState<string | null>(() => treeDraft ? chatId : null);
	const [draftText, setDraftText] = useState("");
	const [draftError, setDraftError] = useState<string | null>(null);
	const [draftSubmitting, setDraftSubmitting] = useState(false);
	const contextAnchorRef = useRef<HTMLElement | null>(null);
	const branchMenuRef = useRef<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLDivElement | null>(null);
	const draftInputRef = useRef<HTMLTextAreaElement | null>(null);
	const drag = useRef<{ pointerId: number; x: number; y: number; originX: number; originY: number } | null>(null);
	const nodeResize = useRef<{ pointerId: number; nodeId: string; x: number; y: number; width: number; height: number } | null>(null);
	const initialFitDone = useRef(false);
	const previousTreeOnly = useRef(treeOnly);
	const savedScale = useRef(false);
	const layout = useMemo(() => data ? buildConversationTree(data, expandedPracticeBranches, orientation, 1, nodeSizes) : { nodes: [], width: 0, height: 0 }, [data, expandedPracticeBranches, orientation, nodeSizes]);
	const displayLayout = useMemo(() => {
		if (!draftSessionId || !data) return layout;
		const parent = [...layout.nodes].filter(node => node.sessionId === draftSessionId).sort((a, b) => a.messageIndex - b.messageIndex).at(-1);
		const width = 320, height = 190, gap = orientation === "right" ? COLUMN_GAP : ROW_GAP;
		const draft: TurnNode = {
			id: draftSessionId + ":tree-draft", sessionId: draftSessionId, messageId: null,
			title: "新问题", answer: "", branchKind: parent?.branchKind ?? null, branchPath: parent?.branchPath ?? "",
			branchStart: false, hasPlan: parent?.hasPlan ?? false, pending: true, messageIds: [], replyMessageIds: [],
			messageIndex: (parent?.messageIndex ?? -1) + 1, parentId: parent?.id ?? null, continuation: true,
			depth: (parent?.depth ?? -1) + 1, hasChildren: false, width, height,
			x: parent ? (orientation === "right" ? parent.x + parent.width + gap : parent.x) : 56,
			y: parent ? (orientation === "right" ? parent.y : parent.y + parent.height / 2 + gap + height / 2) : height / 2 + 28,
		};
		return { nodes: [...layout.nodes, draft], width: Math.max(layout.width, draft.x + width + 56), height: Math.max(layout.height, draft.y + height / 2 + 56) };
	}, [data, draftSessionId, layout, orientation]);
	const currentSessionNodes = layout.nodes.filter(node => node.sessionId === chatId);
	const activeNode = (selectedMessageId ? currentSessionNodes.find(node => node.messageId === selectedMessageId) : undefined) ?? currentSessionNodes.at(-1);
	const keyboardNode = displayLayout.nodes.find(node => node.id === keyboardNodeId) ?? activeNode;
	const contextSession = contextSessionId ? data?.sessions.find(session => session.id === contextSessionId) : undefined;

	useEffect(() => {
		try {
			const storedOrientation = window.localStorage.getItem(TREE_ORIENTATION_KEY);
			if (storedOrientation === "right" || storedOrientation === "down") setOrientation(storedOrientation);
			const storedScale = Number(window.localStorage.getItem(TREE_SCALE_KEY));
			if (Number.isFinite(storedScale) && storedScale >= 0.35 && storedScale <= 1.8) {
				setScale(storedScale);
				savedScale.current = true;
			}
			const storedNodeSizes = JSON.parse(window.localStorage.getItem(TREE_NODE_SIZES_KEY) ?? "{}") as unknown;
			if (storedNodeSizes && typeof storedNodeSizes === "object" && !Array.isArray(storedNodeSizes)) {
				const valid = Object.fromEntries(Object.entries(storedNodeSizes).flatMap(([id, value]) => {
					if (!value || typeof value !== "object") return [];
					const { width, height } = value as Record<string, unknown>;
					if (typeof width !== "number" || typeof height !== "number" || !Number.isFinite(width) || !Number.isFinite(height)) return [];
					return [[id, { width: Math.min(MAX_NODE_WIDTH, Math.max(MIN_NODE_WIDTH, width)), height: Math.min(MAX_NODE_HEIGHT, Math.max(MIN_NODE_HEIGHT, height)) }]];
				}));
				setNodeSizes(valid);
			}
		} catch {
			// Storage may be unavailable in restricted renderer contexts.
		}
		try {
			const camera = JSON.parse(window.sessionStorage.getItem(TREE_CAMERA_KEY) ?? "null") as { x?: unknown; y?: unknown } | null;
			if (typeof camera?.x === "number" && Number.isFinite(camera.x) && typeof camera.y === "number" && Number.isFinite(camera.y)) {
				setOffset({ x: camera.x, y: camera.y });
			}
		} catch {
			// An invalid camera snapshot falls back to the canvas origin.
		}
		setViewReady(true);
	}, []);

	useEffect(() => {
		if (!viewReady) return;
		try { window.localStorage.setItem(TREE_ORIENTATION_KEY, orientation); } catch { /* Optional preference. */ }
	}, [orientation, viewReady]);
	useEffect(() => {
		if (!viewReady) return;
		try { window.localStorage.setItem(TREE_SCALE_KEY, String(scale)); } catch { /* Optional preference. */ }
	}, [scale, viewReady]);
	useEffect(() => {
		if (!viewReady) return;
		try { window.localStorage.setItem(TREE_NODE_SIZES_KEY, JSON.stringify(nodeSizes)); } catch { /* Optional preference. */ }
	}, [nodeSizes, viewReady]);
	useEffect(() => {
		if (!viewReady) return;
		try { window.sessionStorage.setItem(TREE_CAMERA_KEY, JSON.stringify(offset)); } catch { /* Optional camera state. */ }
	}, [offset, viewReady]);

	const loadTree = useCallback((signal?: AbortSignal) => {
		setData(null);
		setError(null);
		return fetch(`/api/chats/${encodeURIComponent(chatId)}/tree`, { signal })
			.then(async response => {
				const result = await response.json() as TreeResponse & { error?: string };
				if (!response.ok) throw new Error(result.error ?? "读取对话树失败。");
				if (!signal?.aborted) setData(result);
			})
			.catch(cause => {
				if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "读取对话树失败。");
			});
	}, [chatId]);

	useEffect(() => {
		const abort = new AbortController();
		void loadTree(abort.signal);
		return () => abort.abort();
	}, [loadTree, treeKey]);

	const fit = useCallback(() => {
		const box = canvasRef.current?.getBoundingClientRect();
		if (!box || !displayLayout.width || !displayLayout.height) return;
		const nextScale = Math.min(1.1, Math.max(0.35, (box.width - 72) / displayLayout.width));
		setScale(nextScale);
		setOffset({ x: Math.max(24, (box.width - displayLayout.width * nextScale) / 2), y: 24 });
	}, [displayLayout.width, displayLayout.height]);
	useEffect(() => {
		if (!data || !viewReady || initialFitDone.current) return;
		initialFitDone.current = true;
		if (savedScale.current) return;
		const frame = requestAnimationFrame(fit);
		return () => cancelAnimationFrame(frame);
	}, [data, fit, viewReady]);
	useEffect(() => {
		if (!viewReady || !data || previousTreeOnly.current === treeOnly) return;
		previousTreeOnly.current = treeOnly;
		const frame = requestAnimationFrame(fit);
		return () => cancelAnimationFrame(frame);
	}, [treeOnly, data, fit, viewReady]);
	useEffect(() => {
		if (!branchNodeId) return;
		const frame = requestAnimationFrame(() => branchMenuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus());
		return () => cancelAnimationFrame(frame);
	}, [branchNodeId]);
	useEffect(() => {
		if (!draftSessionId) return;
		const frame = requestAnimationFrame(() => {
			const box = canvasRef.current?.getBoundingClientRect();
			const draft = displayLayout.nodes.find(node => node.id === draftSessionId + ":tree-draft");
			if (box && draft) setOffset({ x: box.width / 2 - (draft.x + draft.width / 2) * scale, y: box.height / 2 - draft.y * scale });
			draftInputRef.current?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [data, displayLayout.nodes, draftSessionId, scale]);
	const terminalSessionNodeId = useMemo(() => {
		if (!data) return new Map<string, string>();
		const terminals = new Map<string, string>();
		for (const session of data.sessions) {
			const turns = layout.nodes.filter(node => node.sessionId === session.id);
			if (turns.length) terminals.set(session.id, turns.reduce((latest, node) => node.messageIndex > latest.messageIndex ? node : latest).id);
		}
		return terminals;
	}, [data, layout.nodes]);

	const toggleOrientation = () => {
		setOrientation(current => current === "right" ? "down" : "right");
		setOffset({ x: 24, y: 24 });
	};
	const continueLine = (sessionId: string) => {
		setBranchNodeId(null);
		setDraftError(null);
		setDraftText("");
		if (sessionId === chatId) setDraftSessionId(sessionId);
		else onContinueLine?.(sessionId);
	};
	const submitDraftQuestion = async () => {
		const text = draftText.trim();
		if (!text || draftSubmitting || !onSubmitQuestion) {
			if (!text) setDraftError("请输入问题。");
			return;
		}
		setDraftSubmitting(true); setDraftError(null);
		try {
			if (await onSubmitQuestion(text)) {
				setDraftSessionId(null);
				setDraftText("");
			} else setDraftError("问题尚未提交，请检查模型配置或稍后重试。");
		} catch (cause) {
			setDraftError(cause instanceof Error ? cause.message : "提交问题失败。");
		} finally { setDraftSubmitting(false); }
	};

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || (event.target as HTMLElement).closest("button, input, textarea, select, [data-tree-interactive]")) return;
		const origin = offset;
		drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, originX: origin.x, originY: origin.y };
		setDragging(true);
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (!current || current.pointerId !== event.pointerId) return;
		setOffset({ x: current.originX + event.clientX - current.x, y: current.originY + event.clientY - current.y });
	};
	const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (drag.current?.pointerId === event.pointerId) {
			drag.current = null;
			setDragging(false);
		}
	};
	const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (target.closest('[data-testid="conversation-tree-node-content"], [data-tree-interactive]')) return;
		event.preventDefault();
		setScale(current => Math.min(1.8, Math.max(0.35, current * (event.deltaY < 0 ? 1.08 : 0.92))));
	};
	const beginNodeResize = (node: TurnNode, event: ReactPointerEvent<HTMLButtonElement>) => {
		if (event.button !== 0) return;
		event.preventDefault(); event.stopPropagation();
		nodeResize.current = { pointerId: event.pointerId, nodeId: node.id, x: event.clientX, y: event.clientY, width: node.width, height: node.height };
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const moveNodeResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
		const current = nodeResize.current;
		if (!current || current.pointerId !== event.pointerId) return;
		event.preventDefault(); event.stopPropagation();
		const width = Math.min(MAX_NODE_WIDTH, Math.max(MIN_NODE_WIDTH, current.width + (event.clientX - current.x) / scale));
		const height = Math.min(MAX_NODE_HEIGHT, Math.max(MIN_NODE_HEIGHT, current.height + (event.clientY - current.y) / scale));
		setNodeSizes(sizes => ({ ...sizes, [current.nodeId]: { width, height } }));
	};
	const finishNodeResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
		if (nodeResize.current?.pointerId !== event.pointerId) return;
		event.stopPropagation();
		nodeResize.current = null;
	};
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (target.closest("input, textarea, select, [contenteditable=true], [role=menu], [role=dialog]")) return;
		if (target !== canvasRef.current && !target.closest('[data-testid="conversation-tree-node"]')) return;
		if (!keyboardNode) return;
		if (event.key === "Tab" || event.key === "Enter") {
			event.preventDefault();
			const menuNode = event.key === "Enter" && keyboardNode.parentId ? layout.nodes.find(node => node.id === keyboardNode.parentId) : keyboardNode;
			if (menuNode && (menuNode.replyMessageIds.length || menuNode.messageId)) {
				setBranchNodeId(menuNode.id);
				setAnnotationOpenNodeId(null);
			}
			return;
		}
		if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
		event.preventDefault();
		const next = conversationTreeNavigate(layout.nodes, keyboardNode.id, orientation, event.key);
		if (next) { setKeyboardNodeId(next.id); onSelect(next.sessionId, next.messageId); }
	};
	const createExplanationBranch = async (node: TurnNode) => {
		const sourceMessageId = node.replyMessageIds.at(-1) ?? node.messageId;
		if (!sourceMessageId || branchingId) return;
		setBranchingId(node.id); setBranchNodeId(null); setError(null);
		try {
			const response = await fetch(`/api/chats/${encodeURIComponent(node.sessionId)}/branches`, {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind: "explanation", sourceMessageId }),
			});
			const result = await response.json() as { id?: string; error?: string };
			if (!response.ok || !result.id) throw new Error(result.error ?? "无法创建解释分支。");
			onSelect(result.id, null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "创建解释分支失败。");
		} finally { setBranchingId(null); }
	};
	const saveTreeAnnotation = (sessionId: string, messageId: string, value: ReplyAnnotationValue) => {
		setData(current => {
			if (!current) return current;
			const sessionNotes = { ...(current.annotations?.[sessionId] ?? {}) };
			if (value.summary || value.doubt) sessionNotes[messageId] = value;
			else delete sessionNotes[messageId];
			return { ...current, annotations: { ...current.annotations, [sessionId]: sessionNotes } };
		});
		onAnnotationSaved?.(sessionId, messageId, value);
	};
	const deleteLeaf = async (node: TurnNode) => {
		if (!node.messageId || node.pending || node.hasChildren || deletingId) return;
		if (!window.confirm(`删除“${node.title}”以及它之后的内容？此操作无法撤销。`)) return;
		setDeletingId(node.id);
		try {
			const response = await fetch(`/api/chats/${encodeURIComponent(node.sessionId)}/leaf`, {
				method: "DELETE",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ messageId: node.messageId }),
			});
			const result = await response.json() as { error?: string; kind?: "deleted" | "truncated"; chatId?: string; parentChatId?: string };
			if (!response.ok) throw new Error(result.error ?? "删除叶子结点失败。");
			if (result.kind === "deleted" && result.chatId === chatId && result.parentChatId) {
				window.location.assign(`/chat/${encodeURIComponent(result.parentChatId)}?view=tree`);
				return;
			}
			window.location.reload();
		} catch (cause) {
			setDeletingId(null);
			setError(cause instanceof Error ? cause.message : "删除叶子结点失败。");
		}
	};

	const nodes = new Map(displayLayout.nodes.map(node => [node.id, node]));
	const edgePaths: { key: string; d: string; color: string }[] = [];
	for (const node of displayLayout.nodes) {
		if (!node.parentId) continue;
		const parent = nodes.get(node.parentId);
		if (!parent) continue;
		const d = conversationTreeEdgePath(parent, node, orientation);
		edgePaths.push({ key: `${parent.id}-${node.id}`, d, color: conversationTreeNodeColor(node) });
	}

	return (
		<aside className="flex min-h-0 min-w-0 flex-1 flex-col bg-background" data-testid="conversation-tree">
			<div data-tree-interactive className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/70 bg-background px-3 py-2 text-xs">
				<span className="font-semibold text-foreground">拖动节点右下角调整大小</span>
				<button type="button" onClick={fit} className="rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground">适合画布</button>
				<button type="button" data-testid="conversation-tree-orientation-toggle" aria-label={orientation === "right" ? "切换为向下布局" : "切换为向右布局"} title={orientation === "right" ? "切换为向下布局" : "切换为向右布局"} onClick={toggleOrientation} className="rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground">{orientation === "right" ? "向下布局" : "向右布局"}</button>
				{treeOnly && onShowConversation && <button type="button" data-testid="show-conversation-from-tree" onClick={onShowConversation} className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-1 font-medium text-foreground hover:bg-primary/20"><EyeIcon className="size-3.5" />显示对话</button>}
				<span className="hidden text-[10px] text-muted-foreground xl:inline">Tab 子节点 · Enter 兄弟节点 · 方向键导航</span>
			</div>
			<div ref={canvasRef} role="region" aria-label="对话树画布" tabIndex={0} className="relative min-h-0 flex-1 overflow-hidden touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50" onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}
				style={{ backgroundImage: "radial-gradient(var(--border) 0.7px, transparent 0.7px)", backgroundSize: "24px 24px", cursor: dragging ? "grabbing" : "grab" }}>
				{error ? <div role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-destructive">{error}</div>
					: !data ? <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin" />正在整理对话树…</div>
					: <div className="absolute left-0 top-0 origin-top-left" style={{ width: displayLayout.width, height: displayLayout.height, transform: "translate(" + offset.x + "px, " + offset.y + "px) scale(" + scale + ")" }}>
						<svg data-tree-canvas-surface aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" width={displayLayout.width} height={displayLayout.height}>
							{edgePaths.map(edge => <path key={edge.key} d={edge.d} fill="none" stroke={edge.color} strokeOpacity="0.72" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />)}
						</svg>
						{displayLayout.nodes.map(node => {
							const active = node.id === activeNode?.id;
							const isDraftNode = node.sessionId === draftSessionId && node.id.endsWith(":tree-draft");
							const color = conversationTreeNodeColor(node);
							const collapsiblePractice = node.branchStart && node.branchKind === "practice";
							const practiceExpanded = expandedPracticeBranches.has(node.id);
							const canDelete = !node.pending && !node.hasChildren && !!node.messageId;
							const sourceMessageId = node.replyMessageIds.at(-1) ?? node.messageId;
							const noteValues = node.replyMessageIds.map(id => data.annotations?.[node.sessionId]?.[id]).filter((value): value is ReplyAnnotationValue => !!value);
							const summaryCount = noteValues.filter(value => !!value.summary).length;
							const doubtCount = noteValues.filter(value => !!value.doubt).length;
							return <div key={node.id} data-node-id={node.id} className={`group absolute flex min-w-0 flex-col overflow-visible rounded-xl border bg-card shadow-md transition-[box-shadow,border-color,transform] hover:-translate-y-0.5 hover:shadow-lg ${active ? "border-primary ring-2 ring-primary shadow-lg" : "border-border/80"}`}
								style={{ left: node.x, top: node.y - node.height / 2, width: node.width, height: node.height, borderLeftWidth: 4, borderLeftColor: color }}
								onContextMenu={event => { event.preventDefault(); contextAnchorRef.current = event.currentTarget; setContextSessionId(node.sessionId); }}>
								<div data-testid="conversation-tree-node-content" data-tree-interactive className="mx-1 mt-1 mb-8 flex min-h-0 min-w-0 flex-1 flex-col overflow-auto overscroll-contain px-1 [overflow-wrap:anywhere] [&_.lh-prose]:max-w-full [&_.lh-prose]:text-[14px] [&_.lh-prose]:leading-[1.5] [&_img]:h-auto [&_img]:max-w-full [&_svg]:max-w-full [&_pre]:my-1 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_table]:my-1" onWheel={event => event.stopPropagation()}>
								{!isDraftNode && <button type="button" data-testid="conversation-tree-node" tabIndex={keyboardNode?.id === node.id ? 0 : -1} aria-label={conversationTreeNodeLabel(node)} aria-current={active ? "true" : undefined}
									onFocus={() => { setKeyboardNodeId(node.id); onPrefetchSession?.(node.sessionId, node.messageId); }} onMouseEnter={() => onPrefetchSession?.(node.sessionId, node.messageId)} onClick={() => { setKeyboardNodeId(node.id); onSelect(node.sessionId, node.messageId); }}
														className={"flex w-full min-w-0 shrink-0 flex-col px-2 pr-10 pt-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary " + (active ? "bg-primary/10" : "")}>
									<div className="truncate text-[11px] font-mono font-bold tracking-wide text-foreground" title={conversationTreeNodeLabel(node)}>
										{conversationTreeNodeLabel(node)}
									</div>
									<div className="mt-1 whitespace-normal break-words text-[15px] font-bold leading-5 text-foreground">{node.title}</div>
								</button>}
								{isDraftNode && <div className="shrink-0 px-2 pt-1.5 text-[11px] font-mono font-bold text-primary">{conversationTreeNodeLabel(node)}</div>}
								{isDraftNode && <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 px-2 py-2">
									<textarea ref={draftInputRef} data-testid="conversation-tree-question-input" aria-label="在新节点里输入问题" value={draftText} onChange={event => { setDraftText(event.target.value); setDraftError(null); }} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); void submitDraftQuestion(); } }} placeholder="输入问题…" className="min-h-0 min-w-0 flex-1 resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs leading-4 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary" />
									<div className="flex items-center justify-between gap-2"><span role="alert" className="min-w-0 truncate text-[10px] text-destructive">{draftError}</span><button type="button" data-testid="conversation-tree-question-submit" disabled={draftSubmitting || !draftText.trim()} onClick={() => void submitDraftQuestion()} className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50">{draftSubmitting ? "提交中…" : "提问"}</button></div>
								</div>}
								{node.answer && <div className="min-w-0 px-2 pb-2 text-[12px] leading-4 text-foreground/85">
									<div className="text-[14px] font-medium leading-[1.5]"><MessageResponse mode="static">{node.answer}</MessageResponse></div>
								</div>}
								</div>
								{node.replyMessageIds.length > 0 && <div className="absolute inset-x-2 bottom-1.5 z-10 flex items-center gap-1">
									<button type="button" aria-label="查看或编辑总结批注" title={summaryCount ? "查看我的总结" : "添加我的总结"} aria-expanded={annotationOpenNodeId === node.id} onClick={event => { event.stopPropagation(); setAnnotationOpenNodeId(current => current === node.id ? null : node.id); }} className="inline-flex items-center gap-1 rounded border border-sky-500/25 bg-background/95 px-1.5 py-1 text-[10px] font-semibold text-sky-700 hover:bg-sky-500/10 dark:text-sky-200"><BookOpenTextIcon className="size-3.5" />总结{summaryCount ? " · " + summaryCount : ""}</button>
									<button type="button" aria-label="查看或编辑疑惑点批注" title={doubtCount ? "查看我的疑惑点" : "添加我的疑惑点"} aria-expanded={annotationOpenNodeId === node.id} onClick={event => { event.stopPropagation(); setAnnotationOpenNodeId(current => current === node.id ? null : node.id); }} className="inline-flex items-center gap-1 rounded border border-violet-500/25 bg-background/95 px-1.5 py-1 text-[10px] font-semibold text-violet-700 hover:bg-violet-500/10 dark:text-violet-200"><CircleHelpIcon className="size-3.5" />疑惑{doubtCount ? " · " + doubtCount : ""}</button>
								</div>}
								{annotationOpenNodeId === node.id && <div data-tree-interactive role="dialog" aria-label="总结与疑惑点批注" className="absolute left-0 top-full z-40 mt-2 max-h-[min(60vh,32rem)] w-[min(30rem,calc(100vw-2rem))] overflow-auto rounded-xl border bg-background p-3 text-xs text-foreground shadow-xl">
									{node.replyMessageIds.map((messageId, index) => <section key={messageId} className="border-b border-border/60 pb-2 last:border-0 last:pb-0">
										<p className="text-[10px] font-semibold text-muted-foreground">第 {index + 1} 条回复</p>
							<ReplyAnnotations sessionId={node.sessionId} messageId={messageId} value={data.annotations?.[node.sessionId]?.[messageId]} ready={true} onSaved={(id, value) => saveTreeAnnotation(node.sessionId, id, value)} />
									</section>)}
								</div>}
								{sourceMessageId && <><button type="button" aria-label="从此节点继续" title="从此节点继续" aria-expanded={branchNodeId === node.id} onClick={event => { event.stopPropagation(); setBranchNodeId(current => current === node.id ? null : node.id); }} className="absolute right-1.5 top-1/2 z-20 grid size-7 -translate-y-1/2 place-items-center rounded-full border border-border/80 bg-background text-muted-foreground shadow-sm transition-colors hover:border-primary/50 hover:bg-accent hover:text-foreground"><PlusIcon className="size-3.5" /></button>
									{branchNodeId === node.id && <div ref={branchMenuRef} data-tree-interactive role="menu" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setBranchNodeId(null); } }} className="absolute right-10 top-1/2 z-40 flex w-44 -translate-y-1/2 flex-col gap-1 rounded-lg border bg-background p-1.5 text-xs shadow-xl">
										{terminalSessionNodeId.get(node.sessionId) === node.id && <button type="button" role="menuitem" disabled={branchingId !== null || (!onContinueLine && node.sessionId !== chatId)} onClick={() => continueLine(node.sessionId)} className="flex items-center gap-2 rounded px-2 py-2 text-left hover:bg-accent disabled:opacity-50"><CornerDownLeftIcon className="size-3.5" />继续当前线路</button>}
										<button type="button" role="menuitem" disabled={branchingId !== null} onClick={() => void createExplanationBranch(node)} className="flex items-center gap-2 rounded px-2 py-2 text-left hover:bg-accent disabled:opacity-50"><GitBranchIcon className="size-3.5" />继续解释</button>
										<button type="button" role="menuitem" disabled={branchingId !== null} onClick={() => { setPracticeSource({ sessionId: node.sessionId, messageId: sourceMessageId }); setBranchNodeId(null); }} className="flex items-center gap-2 rounded px-2 py-2 text-left hover:bg-accent disabled:opacity-50"><DumbbellIcon className="size-3.5" />设置练习分支</button>
									</div>}</>}
								{canDelete && <button type="button" data-testid="delete-conversation-tree-leaf" aria-label="删除末端叶子结点" title="删除末端叶子结点" disabled={deletingId !== null}
									onClick={(event) => { event.stopPropagation(); void deleteLeaf(node); }}
									className="absolute right-2 top-2 rounded-md border border-border/70 bg-background/90 p-1.5 text-muted-foreground opacity-0 transition-opacity hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40">
									{deletingId === node.id ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <Trash2Icon className="size-3.5" />}
								</button>}
								{collapsiblePractice && <button type="button" aria-expanded={practiceExpanded} aria-label={practiceExpanded ? "收起练习分支" : "展开练习分支"} title={practiceExpanded ? "收起练习分支" : "展开练习分支"}
									onClick={() => setExpandedPracticeBranches(current => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })}
										className="absolute right-10 bottom-2 rounded border border-border/70 bg-background/90 px-1.5 py-1 text-[9px] text-muted-foreground hover:text-foreground">{practiceExpanded ? "收起" : "展开"}</button>}
								<button type="button" aria-label="拖动调整节点大小" title="拖动调整节点大小" data-testid="conversation-tree-node-resizer" data-tree-interactive className="absolute bottom-0 right-0 z-30 size-5 cursor-nwse-resize touch-none rounded-tl-md border-l border-t border-border/70 bg-background/95 opacity-70 hover:bg-accent hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" onPointerDown={event => beginNodeResize(node, event)} onPointerMove={moveNodeResize} onPointerUp={finishNodeResize} onPointerCancel={finishNodeResize}><span aria-hidden className="absolute bottom-1 right-1 size-2 border-b-2 border-r-2 border-muted-foreground" /></button>
							</div>;
						})}
					</div>}
			</div>
			{contextSessionId && contextSession && <MenuShell anchorRef={contextAnchorRef} testid="conversation-tree-node-context-menu" preferredSide="down"
				menuClass="flex w-56 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
				onClose={() => { setContextSessionId(null); return "closed"; }}>
				<PluginSessionContextActions
					context={{ placement: "session-context", surface: "session-context", sessionId: contextSessionId, kind: contextSession.branch?.kind === "practice" ? "practice" : "teaching" }}
					onRun={() => setContextSessionId(null)}
				/>
			</MenuShell>}
			{practiceSource && <BranchCreateDialog chatId={practiceSource.sessionId} sourceMessageId={practiceSource.messageId} onClose={() => setPracticeSource(null)} onCreated={id => { setPracticeSource(null); onSelect(id, null); }} />}
		</aside>
	);
}
