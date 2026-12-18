"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { LocateFixedIcon, LoaderCircleIcon, MinusIcon, PlusIcon, WorkflowIcon } from "lucide-react";
import type { ChatBranch } from "@/src/core";

interface TreeMessage { id: string; role: "user" | "assistant" | "toolResult" | "custom"; customType?: string; text: string }
interface SessionSnapshot {
	id: string;
	title: string;
	createdAt: string;
	branch?: Pick<ChatBranch, "parentChatId" | "rootChatId" | "sourceMessageId" | "kind" | "createdAt">;
	hasPlan: boolean;
	messages: TreeMessage[];
}
interface TreeResponse { rootId: string; sessions: SessionSnapshot[] }
interface TurnNode {
	id: string;
	sessionId: string;
	messageId: string | null;
	title: string;
	answer: string;
	branchTitle: string;
	branchKind: ChatBranch["kind"] | null;
	branchStart: boolean;
	hasPlan: boolean;
	pending: boolean;
	messageIds: string[];
	messageIndex: number;
	parentId: string | null;
	continuation: boolean;
	depth: number;
	x: number;
	y: number;
}

const CARD_WIDTH = 278;
const CARD_HEIGHT = 150;
const COLUMN_GAP = 92;
const ROW_GAP = 48;
const TYPE_LABEL: Record<string, string> = { explanation: "解释", practice: "练习" };

function messageText(message: TreeMessage): string {
	return message.text.trim();
}

function nodeColor(node: TurnNode): string {
	if (node.branchKind === "practice") return "#3b82f6";
	if (node.hasPlan) return "#22a06b";
	return "var(--foreground)";
}

function buildTree(response: TreeResponse, expandedPracticeBranches: ReadonlySet<string>): { nodes: TurnNode[]; width: number; height: number } {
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

	const addEdge = (parentId: string | null, child: TurnNode) => {
		if (!parentId) return;
		const list = childIds.get(parentId) ?? [];
		list.push(child.id);
		childIds.set(parentId, list);
	};
	const makeTurns = (session: SessionSnapshot, parent?: SessionSnapshot): TurnNode[] => {
		const inheritedIds = new Set(parent?.messages.map(message => message.id) ?? []);
		const own = session.messages.map((message, index) => ({ message, index }))
			.filter(({ message }) => !session.branch || !inheritedIds.has(message.id));
		const turns: TurnNode[] = [];
		// A visual node is one complete learner round: one learner prompt plus
		// all following assistant/custom responses until the next learner prompt.
		for (const entry of own) {
			const { message, index } = entry;
			const isLearnerTurn = message.role === "user" || (message.role === "custom" && message.customType === "practice-thinking");
			if (isLearnerTurn) {
				const title = messageText(message) || (message.role === "custom" ? "我的作答" : "继续提问");
				const turn: TurnNode = {
					id: `${session.id}:${message.id || index}`,
					sessionId: session.id,
					messageId: message.id || null,
					title,
					answer: "",
					branchTitle: session.title,
					branchKind: session.branch?.kind ?? null,
					branchStart: !!session.branch && turns.length === 0,
					hasPlan: session.hasPlan,
					pending: false,
					messageIds: message.id ? [message.id] : [],
					messageIndex: index,
					parentId: null,
					continuation: true,
					depth: 0, x: 0, y: 0,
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

	const locateSource = (parent: SessionSnapshot, turns: TurnNode[]): string | null => {
		if (!turns.length) return null;
		return turns.at(-1)?.id ?? null;
	};
	const resolveSource = (childSession: SessionSnapshot, parentSession: SessionSnapshot, parentTurns: TurnNode[]): string | null => {
		const sourceId = childSession.branch?.sourceMessageId;
		if (sourceId) {
			const exact = parentTurns.find(turn => turn.messageIds.includes(sourceId));
			if (exact) return exact.id;
			// A nested branch can start from a turn inherited from its parent.
			// That turn belongs to an ancestor session, so resolve against nodes
			// already built for the whole tree before falling back to this session.
			const inherited = [...nodes.values()].find(turn => turn.messageIds.includes(sourceId));
			if (inherited) return inherited.id;
			const sourceIndex = parentSession.messages.findIndex(message => message.id === sourceId);
			if (sourceIndex >= 0) {
				const previous = [...parentTurns].reverse().find(turn => turn.messageIndex <= sourceIndex);
				if (previous) return previous.id;
			}
		}
		return locateSource(parentSession, parentTurns);
	};

	const buildSession = (session: SessionSnapshot, parent?: SessionSnapshot, sourceTurnId: string | null = null) => {
		const turns = makeTurns(session, parent);
		turnsBySession.set(session.id, turns);
		if (turns.length === 0) {
			const pending: TurnNode = {
				id: `${session.id}:empty`, sessionId: session.id, messageId: null,
				title: session.branch ? "在这个分支里提问" : "从这里开始学习",
				answer: "", branchTitle: session.title, branchKind: session.branch?.kind ?? null, branchStart: !!session.branch,
				hasPlan: session.hasPlan, pending: true, messageIds: [], messageIndex: -1,
				parentId: sourceTurnId, continuation: !session.branch, depth: 0, x: 0, y: 0,
			};
			nodes.set(pending.id, pending);
			addEdge(sourceTurnId, pending);
			turns.push(pending);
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
		const directChildren = children.get(session.id) ?? [];
		for (const child of directChildren) {
			const childSource = resolveSource(child, session, turns);
			buildSession(child, session, childSource);
		}
	};
	buildSession(root);

	const placed = new Set<string>();
	const place = (id: string, depth: number, state: { row: number }): number => {
		const node = nodes.get(id);
		if (!node) return 0;
		node.depth = depth;
		node.x = depth * (CARD_WIDTH + COLUMN_GAP) + 56;
		placed.add(id);
		const ids = childIds.get(id) ?? [];
		ids.sort((a, b) => Number(nodes.get(b)?.continuation ?? false) - Number(nodes.get(a)?.continuation ?? false));
		childIds.set(id, ids);
		const collapsedPractice = node.branchStart && node.branchKind === "practice" && !expandedPracticeBranches.has(id);
		if (!ids.length || collapsedPractice) {
			node.y = state.row++ * (CARD_HEIGHT + ROW_GAP) + CARD_HEIGHT / 2;
		} else {
			const ys = ids.map(childId => place(childId, depth + 1, state));
			node.y = ys.reduce((sum, value) => sum + value, 0) / ys.length;
		}
		return node.y;
	};
	const treeRoot = nodes.get(`${root.id}:empty`) ?? turnsBySession.get(root.id)?.[0];
	if (treeRoot) place(treeRoot.id, 0, { row: 0 });
	const values = [...nodes.values()].filter(node => placed.has(node.id));
	return {
		nodes: values,
		width: Math.max(900, ...values.map(node => node.x + CARD_WIDTH + 56)),
		height: Math.max(430, ...values.map(node => node.y + CARD_HEIGHT / 2 + 56)),
	};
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
	const [scale, setScale] = useState(0.9);
	const [offset, setOffset] = useState({ x: 24, y: 24 });
	const canvasRef = useRef<HTMLDivElement | null>(null);
	const drag = useRef<{ pointerId: number; x: number; y: number; originX: number; originY: number } | null>(null);
	const layout = useMemo(() => data ? buildTree(data, expandedPracticeBranches) : { nodes: [], width: 0, height: 0 }, [data, expandedPracticeBranches]);
	const currentSessionNodes = layout.nodes.filter(node => node.sessionId === chatId);
	const activeNode = (selectedMessageId ? currentSessionNodes.find(node => node.messageId === selectedMessageId) : undefined) ?? currentSessionNodes.at(-1);

	useEffect(() => {
		const abort = new AbortController();
		setData(null); setError(null);
		fetch(`/api/chats/${encodeURIComponent(chatId)}/tree`, { signal: abort.signal })
			.then(async response => {
				const result = await response.json() as TreeResponse & { error?: string };
				if (!response.ok) throw new Error(result.error ?? "读取对话树失败。");
				setData(result);
			})
			.catch(cause => { if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "读取对话树失败。"); });
		return () => abort.abort();
	}, [chatId, treeKey]);

	const fit = useCallback(() => {
		const box = canvasRef.current?.getBoundingClientRect();
		if (!box || !layout.width || !layout.height) return;
		const nextScale = Math.min(1.1, Math.max(0.35, Math.min((box.width - 72) / layout.width, (box.height - 72) / layout.height)));
		setScale(nextScale);
		setOffset({ x: (box.width - layout.width * nextScale) / 2, y: (box.height - layout.height * nextScale) / 2 });
	}, [layout.width, layout.height]);
	useEffect(() => { if (data) requestAnimationFrame(fit); }, [data, fit]);

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
		const origin = offset;
		drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, originX: origin.x, originY: origin.y };
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (!current || current.pointerId !== event.pointerId) return;
		setOffset({ x: current.originX + event.clientX - current.x, y: current.originY + event.clientY - current.y });
	};
	const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (drag.current?.pointerId === event.pointerId) drag.current = null;
	};
	const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
		if (!event.ctrlKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
		event.preventDefault();
		setScale(current => Math.min(1.8, Math.max(0.35, current * (event.deltaY < 0 ? 1.08 : 0.92))));
	};
	const nodes = new Map(layout.nodes.map(node => [node.id, node]));
	const edgePaths: { key: string; d: string; color: string }[] = [];
	for (const node of layout.nodes) {
		if (!node.parentId) continue;
		const parent = nodes.get(node.parentId);
		if (!parent) continue;
		const startX = parent.x + CARD_WIDTH;
		const startY = parent.y;
		const endX = node.x;
		const endY = node.y;
		const midX = startX + Math.max(24, (endX - startX) / 2);
		edgePaths.push({ key: `${parent.id}-${node.id}`, d: `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`, color: nodeColor(node) });
	}

	return (
		<aside className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border/70 bg-background" data-testid="conversation-tree">
			<div className="flex h-[60px] shrink-0 items-center gap-2 border-b border-border/70 px-3">
				<WorkflowIcon className="size-4 text-muted-foreground" />
				<div className="min-w-0 flex-1">
					<div className="text-xs font-medium">对话树</div>
					<div className="text-[10px] text-muted-foreground">平移画布 · 滚轮缩放 · 点击节点定位</div>
				</div>
				<button type="button" onClick={() => setScale(value => Math.max(0.35, value * 0.85))} aria-label="缩小" title="缩小" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent"><MinusIcon className="size-3.5" /></button>
				<span className="w-10 text-center font-mono text-[10px] text-muted-foreground">{Math.round(scale * 100)}%</span>
				<button type="button" onClick={() => setScale(value => Math.min(1.8, value * 1.18))} aria-label="放大" title="放大" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent"><PlusIcon className="size-3.5" /></button>
				<button type="button" onClick={fit} aria-label="适应画布" title="适应画布" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent"><LocateFixedIcon className="size-3.5" /></button>
			</div>
			<div ref={canvasRef} className="relative min-h-0 flex-1 overflow-hidden touch-none select-none" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}
				style={{ backgroundImage: "radial-gradient(var(--border) 0.7px, transparent 0.7px)", backgroundSize: "24px 24px", cursor: drag.current ? "grabbing" : "grab" }}>
				{error ? <div role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-destructive">{error}</div>
					: !data ? <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin" />正在整理对话树…</div>
					: <div className="absolute left-0 top-0 origin-top-left" style={{ width: layout.width, height: layout.height, transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}>
						<svg aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" width={layout.width} height={layout.height}>
							{edgePaths.map(edge => <path key={edge.key} d={edge.d} fill="none" stroke={edge.color} strokeOpacity="0.48" strokeWidth="1.5" />)}
						</svg>
						{layout.nodes.map(node => {
							const active = node.id === activeNode?.id;
							const color = nodeColor(node);
							const collapsiblePractice = node.branchStart && node.branchKind === "practice";
							const practiceExpanded = expandedPracticeBranches.has(node.id);
							return <div key={node.id} className={`absolute h-[150px] w-[278px] overflow-hidden rounded-lg border bg-card shadow-sm transition-[box-shadow,border-color,transform] hover:-translate-y-0.5 hover:shadow-md ${active ? "ring-1 ring-primary/60" : "border-border/80"}`}
								style={{ left: node.x, top: node.y - CARD_HEIGHT / 2, borderLeftWidth: 3, borderLeftColor: color }}>
								<button type="button" data-testid="conversation-tree-node" data-node-id={node.id} aria-label={`第 ${node.depth + 1} 轮对话：${node.title}`} aria-current={active ? "true" : undefined}
									onClick={() => onSelect(node.sessionId, node.messageId)}
									className="flex h-full w-full flex-col p-3 pr-14 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
									<div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground">
										<span>第 {node.depth + 1} 轮</span>
										<span className="opacity-50">·</span><span>{node.branchKind ? TYPE_LABEL[node.branchKind] : "主线"}</span>
										<span className="opacity-50">·</span><span className="truncate">{node.branchTitle}</span>
										{node.pending && <span className="ml-auto rounded-sm border border-border px-1 py-0.5 normal-case tracking-normal">待提问</span>}
									</div>
									<div className="mt-2 line-clamp-3 text-[13px] font-medium leading-5 text-foreground">{node.title}</div>
									{node.answer && <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">{node.answer}</div>}
								</button>
								{collapsiblePractice && <button type="button" aria-expanded={practiceExpanded} aria-label={practiceExpanded ? "收起练习分支" : "展开练习分支"} title={practiceExpanded ? "收起练习分支" : "展开练习分支"}
									onClick={() => setExpandedPracticeBranches(current => { const next = new Set(current); if (next.has(node.id)) next.delete(node.id); else next.add(node.id); return next; })}
									className="absolute right-2 top-2 rounded border border-border/70 bg-background/90 px-1.5 py-1 text-[9px] text-muted-foreground hover:text-foreground">{practiceExpanded ? "收起" : "展开"}</button>}
							</div>;
						})}
					</div>}
			</div>
		</aside>
	);
}
