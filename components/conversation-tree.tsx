"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { ArrowDownIcon, ArrowRightIcon, LoaderCircleIcon, Trash2Icon } from "lucide-react";
import type { ChatBranch } from "@/src/core";

interface TreeMessage { id: string; role: "user" | "assistant" | "toolResult" | "custom"; customType?: string; text: string }
export interface SessionSnapshot {
	id: string;
	title: string;
	createdAt: string;
	branch?: Pick<ChatBranch, "parentChatId" | "rootChatId" | "sourceMessageId" | "kind" | "createdAt">;
	hasPlan: boolean;
	messages: TreeMessage[];
}
export interface TreeResponse { rootId: string; sessions: SessionSnapshot[] }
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
	messageIndex: number;
	parentId: string | null;
	continuation: boolean;
	depth: number;
	hasChildren: boolean;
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
): { nodes: TurnNode[]; width: number; height: number } {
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
				const turn: TurnNode = {
					id: `${session.id}:${message.id || index}`,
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
					messageIndex: index,
					parentId: null,
					continuation: true,
					depth: 0,
					hasChildren: false,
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
			const pending: TurnNode = {
				id: `${session.id}:empty`, sessionId: session.id, messageId: null,
				title: session.branch ? "在这个分支里提问" : "从这里开始学习",
				answer: "", branchKind: session.branch?.kind ?? null, branchPath,
				branchStart: !!session.branch, hasPlan: session.hasPlan, pending: true,
				messageIds: [], messageIndex: -1, parentId: sourceTurnId,
				continuation: !session.branch, depth: 0, hasChildren: false, x: 0, y: 0,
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

	const rowBySession = new Map(orderedSessionIds.map((sessionId, index) => [sessionId, index]));
	for (const sessionId of orderedSessionIds) {
		const row = rowBySession.get(sessionId) ?? 0;
		const turns = turnsBySession.get(sessionId) ?? [];
		let previous: TurnNode | undefined;
		for (const turn of turns) {
			const parent = turn.parentId ? nodes.get(turn.parentId) : undefined;
			turn.depth = parent ? parent.depth + 1 : 0;
			if (orientation === "right") {
				turn.x = parent ? parent.x + CARD_WIDTH + COLUMN_GAP : 56;
				if (previous && previous.sessionId === turn.sessionId) turn.x = previous.x + CARD_WIDTH + COLUMN_GAP;
				turn.y = row * (CARD_HEIGHT + ROW_GAP) + CARD_HEIGHT / 2 + 28;
			} else {
				turn.x = 56 + (branchColumnBySession.get(sessionId) ?? 0) * (CARD_WIDTH + COLUMN_GAP);
				turn.y = previous && previous.sessionId === turn.sessionId
					? previous.y + CARD_HEIGHT + ROW_GAP
					: parent ? parent.y + CARD_HEIGHT + ROW_GAP : CARD_HEIGHT / 2 + 28;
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
		width: Math.max(900, ...visible.map(node => node.x + CARD_WIDTH + 56)),
		height: Math.max(430, ...visible.map(node => node.y + CARD_HEIGHT / 2 + 56)),
	};
}

export function conversationTreeEdgePath(parent: TurnNode, node: TurnNode, orientation: TreeOrientation): string {
	if (orientation === "down" && parent.x === node.x) {
		return `M ${parent.x + CARD_WIDTH / 2} ${parent.y + CARD_HEIGHT / 2} V ${node.y - CARD_HEIGHT / 2}`;
	}
	const startX = parent.x + CARD_WIDTH;
	const endX = node.x;
	if (orientation === "right" && parent.y === node.y) return `M ${startX} ${parent.y} H ${endX}`;
	return `M ${startX} ${parent.y} H ${Math.max(startX + 20, endX - 20)} V ${node.y} H ${endX}`;
}

export function ConversationTree({
	chatId,
	selectedMessageId,
	treeKey,
	onSelect,
}: {
	chatId: string;
	selectedMessageId?: string | null;
	treeKey: string;
	onSelect: (sessionId: string, messageId: string | null) => void;
}) {
	const [data, setData] = useState<TreeResponse | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [expandedPracticeBranches, setExpandedPracticeBranches] = useState<Set<string>>(() => new Set());
	const [scale, setScale] = useState(0.78);
	const [offset, setOffset] = useState({ x: 24, y: 24 });
	const [orientation, setOrientation] = useState<TreeOrientation>("right");
	const [viewReady, setViewReady] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const canvasRef = useRef<HTMLDivElement | null>(null);
	const drag = useRef<{ pointerId: number; x: number; y: number; originX: number; originY: number } | null>(null);
	const initialFitDone = useRef(false);
	const savedScale = useRef(false);
	const layout = useMemo(() => data ? buildConversationTree(data, expandedPracticeBranches, orientation) : { nodes: [], width: 0, height: 0 }, [data, expandedPracticeBranches, orientation]);
	const currentSessionNodes = layout.nodes.filter(node => node.sessionId === chatId);
	const activeNode = (selectedMessageId ? currentSessionNodes.find(node => node.messageId === selectedMessageId) : undefined) ?? currentSessionNodes.at(-1);

	useEffect(() => {
		try {
			const storedOrientation = window.localStorage.getItem(TREE_ORIENTATION_KEY);
			if (storedOrientation === "right" || storedOrientation === "down") setOrientation(storedOrientation);
			const storedScale = Number(window.localStorage.getItem(TREE_SCALE_KEY));
			if (Number.isFinite(storedScale) && storedScale >= 0.35 && storedScale <= 1.8) {
				setScale(storedScale);
				savedScale.current = true;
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
		try { window.sessionStorage.setItem(TREE_CAMERA_KEY, JSON.stringify(offset)); } catch { /* Optional camera state. */ }
	}, [offset, viewReady]);

	const loadTree = useCallback((signal?: AbortSignal) => {
		setData(null);
		setError(null);
		return fetch(`/api/chats/${encodeURIComponent(chatId)}/tree`, { signal })
			.then(async response => {
				const result = await response.json() as TreeResponse & { error?: string };
				if (!response.ok) throw new Error(result.error ?? "读取对话树失败。");
				setData(result);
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
		if (!box || !layout.width || !layout.height) return;
		const nextScale = Math.min(1.1, Math.max(0.35, (box.width - 72) / layout.width));
		setScale(nextScale);
		setOffset({ x: Math.max(24, (box.width - layout.width * nextScale) / 2), y: 24 });
	}, [layout.width, layout.height]);
	useEffect(() => {
		if (!data || !viewReady || initialFitDone.current) return;
		initialFitDone.current = true;
		if (savedScale.current) return;
		const frame = requestAnimationFrame(fit);
		return () => cancelAnimationFrame(frame);
	}, [data, fit, viewReady]);

	const toggleOrientation = () => {
		setOrientation(current => current === "right" ? "down" : "right");
		setOffset({ x: 24, y: 24 });
	};

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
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
		if (!event.ctrlKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
		event.preventDefault();
		setScale(current => Math.min(1.8, Math.max(0.35, current * (event.deltaY < 0 ? 1.08 : 0.92))));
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

	const nodes = new Map(layout.nodes.map(node => [node.id, node]));
	const edgePaths: { key: string; d: string; color: string }[] = [];
	for (const node of layout.nodes) {
		if (!node.parentId) continue;
		const parent = nodes.get(node.parentId);
		if (!parent) continue;
		const d = conversationTreeEdgePath(parent, node, orientation);
		edgePaths.push({ key: `${parent.id}-${node.id}`, d, color: conversationTreeNodeColor(node) });
	}

	return (
		<aside className="flex min-h-0 min-w-0 flex-1 flex-col bg-background" data-testid="conversation-tree">
			<div ref={canvasRef} className="relative min-h-0 flex-1 overflow-hidden touch-none select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}
				style={{ backgroundImage: "radial-gradient(var(--border) 0.7px, transparent 0.7px)", backgroundSize: "24px 24px", cursor: dragging ? "grabbing" : "grab" }}>
				<button type="button" data-testid="conversation-tree-orientation-toggle" aria-label={orientation === "right" ? "切换为向下布局" : "切换为向右布局"}
					title={orientation === "right" ? "切换为向下布局" : "切换为向右布局"} onClick={toggleOrientation}
					className="absolute right-3 top-3 z-10 flex size-9 items-center justify-center rounded-md border border-border/80 bg-background/90 text-muted-foreground shadow-sm transition-colors hover:bg-accent hover:text-foreground">
					{orientation === "right" ? <ArrowDownIcon className="size-4" aria-hidden /> : <ArrowRightIcon className="size-4" aria-hidden />}
				</button>
				{error ? <div role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-destructive">{error}</div>
					: !data ? <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin" />正在整理对话树…</div>
					: <div className="absolute left-0 top-0 origin-top-left" style={{ width: layout.width, height: layout.height, transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}>
						<svg aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" width={layout.width} height={layout.height}>
							{edgePaths.map(edge => <path key={edge.key} d={edge.d} fill="none" stroke={edge.color} strokeOpacity="0.72" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />)}
						</svg>
						{layout.nodes.map(node => {
							const active = node.id === activeNode?.id;
							const color = conversationTreeNodeColor(node);
							const collapsiblePractice = node.branchStart && node.branchKind === "practice";
							const practiceExpanded = expandedPracticeBranches.has(node.id);
							const canDelete = !node.pending && !node.hasChildren && !!node.messageId;
							return <div key={node.id} className={`group absolute h-[150px] w-[278px] overflow-hidden rounded-lg border bg-card shadow-sm transition-[box-shadow,border-color,transform] hover:-translate-y-0.5 hover:shadow-md ${active ? "border-primary ring-2 ring-primary shadow-md" : "border-border/80"}`}
								style={{ left: node.x, top: node.y - CARD_HEIGHT / 2, borderLeftWidth: 3, borderLeftColor: color }}>
								<button type="button" data-testid="conversation-tree-node" data-node-id={node.id} aria-label={conversationTreeNodeLabel(node)} aria-current={active ? "true" : undefined}
									onClick={() => onSelect(node.sessionId, node.messageId)}
									className={`flex h-full w-full flex-col p-3 pr-14 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${active ? "bg-primary/10" : ""}`}>
									<div className="truncate text-[10px] font-mono font-semibold tracking-normal text-foreground" title={conversationTreeNodeLabel(node)}>
										{conversationTreeNodeLabel(node)}
									</div>
									<div className="mt-2 line-clamp-3 text-[14px] font-semibold leading-5 text-foreground">{node.title}</div>
									{node.answer && <div className="mt-1 line-clamp-2 text-[12px] font-medium leading-4 text-foreground/80">{node.answer}</div>}
								</button>
								{canDelete && <button type="button" data-testid="delete-conversation-tree-leaf" aria-label="删除末端叶子结点" title="删除末端叶子结点" disabled={deletingId !== null}
									onClick={(event) => { event.stopPropagation(); void deleteLeaf(node); }}
									className="absolute right-2 top-2 rounded-md border border-border/70 bg-background/90 p-1.5 text-muted-foreground opacity-0 transition-opacity hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40">
									{deletingId === node.id ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : <Trash2Icon className="size-3.5" />}
								</button>}
								{collapsiblePractice && <button type="button" aria-expanded={practiceExpanded} aria-label={practiceExpanded ? "收起练习分支" : "展开练习分支"} title={practiceExpanded ? "收起练习分支" : "展开练习分支"}
									onClick={() => setExpandedPracticeBranches(current => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })}
									className="absolute right-2 bottom-2 rounded border border-border/70 bg-background/90 px-1.5 py-1 text-[9px] text-muted-foreground hover:text-foreground">{practiceExpanded ? "收起" : "展开"}</button>}
							</div>;
						})}
					</div>}
			</div>
		</aside>
	);
}
