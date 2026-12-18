"use client";

import { useEffect, useRef, useState } from "react";
import { HostDialog } from "@/components/host-dialog";
import type { ChatBranchKind, PracticeBranchSettings } from "@/src/core";
import { GitBranchIcon, LoaderCircleIcon } from "lucide-react";

export function BranchCreateDialog({
	chatId,
	sourceMessageId,
	onClose,
	onCreated,
}: {
	chatId: string;
	sourceMessageId: string | null;
	onClose: () => void;
	onCreated: (id: string) => void;
}) {
	const [kind, setKind] = useState<ChatBranchKind>("explanation");
	const [question, setQuestion] = useState("");
	const [difficulty, setDifficulty] = useState("medium");
	const [types, setTypes] = useState<string[]>(["复述题", "简答题"]);
	const [count, setCount] = useState(5);
	const [focus, setFocus] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const initialFocus = useRef<HTMLElement | null>(null);

	useEffect(() => {
		setKind("explanation"); setQuestion(""); setDifficulty("medium");
		setTypes(["复述题", "简答题"]); setCount(5); setFocus(""); setBusy(false); setError(null);
	}, [chatId, sourceMessageId]);

	const close = () => { if (!busy) onClose(); };
	const toggleType = (value: string) => setTypes(current => current.includes(value) ? current.filter(type => type !== value) : [...current, value]);
	const submit = async () => {
		if (busy) return;
		const practice: PracticeBranchSettings = { difficulty, types, count, ...(focus.trim() ? { focus: focus.trim() } : {}) };
		const firstMessage = kind === "practice"
			? `请根据当前对话生成 ${count} 道练习题。难度：${difficulty === "easy" ? "简单" : difficulty === "hard" ? "困难" : "中等"}；题型：${types.join("、") || "由你选择"}。${focus.trim() ? `重点：${focus.trim()}。` : ""}复述题请让我用自己的话讲解，并在我回答后给出你的解答与反馈。`
			: question.trim();
		if (!firstMessage) { setError("先写下你想追问的问题。"); return; }
		setBusy(true); setError(null);
		try {
			const created = await fetch(`/api/chats/${encodeURIComponent(chatId)}/branches`, {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind, sourceMessageId: sourceMessageId ?? undefined, question: firstMessage, ...(kind === "practice" ? { practice } : {}) }),
			});
			const result = await created.json() as { id?: string; error?: string };
			if (!created.ok || !result.id) throw new Error(result.error ?? "无法创建分支。");
			const started = await fetch("/api/chat", {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ chatId: result.id, input: { type: "continue" } }),
			});
			// The question was saved atomically with creation. Open the branch
			// even if model admission fails; its normal error/retry UI owns recovery.
			if (started.ok) void started.body?.cancel();
			onCreated(result.id);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "创建分支失败。");
			setBusy(false);
		}
	};

	return (
		<HostDialog open={sourceMessageId !== null} onClose={close} initialFocusRef={initialFocus} aria-labelledby="branch-create-title"
			frame={<div className="w-[34rem] max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-5 shadow-xl" data-testid="branch-create-dialog" />}>
			<div className="flex items-center gap-2">
				<GitBranchIcon className="size-4 text-muted-foreground" />
				<h2 id="branch-create-title" className="text-sm font-semibold">从这里创建分支</h2>
			</div>
			<div className="mt-4 flex gap-2 rounded-md border border-border/70 p-1">
				{(["explanation", "practice"] as const).map(value => <button key={value} type="button" aria-pressed={kind === value}
					onClick={() => { setKind(value); setError(null); }}
					className={`flex-1 rounded px-3 py-1.5 text-xs transition-colors ${kind === value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
					{value === "explanation" ? "追问与解释" : "生成练习"}
				</button>)}
			</div>
			{kind === "explanation" ? (
				<label className="mt-4 block text-xs text-muted-foreground">你的问题
					<textarea ref={node => { initialFocus.current = node; }} value={question} onChange={event => setQuestion(event.target.value)}
						placeholder="例如：这里为什么需要极限？请结合刚才的推导解释。" rows={4}
						className="mt-2 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" />
				</label>
			) : (
				<div className="mt-4 grid grid-cols-2 gap-3">
					<label className="text-xs text-muted-foreground">难度
						<select value={difficulty} onChange={event => setDifficulty(event.target.value)} className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
							<option value="easy">简单</option><option value="medium">中等</option><option value="hard">困难</option>
						</select>
					</label>
					<label className="text-xs text-muted-foreground">题目数量
						<input type="number" min={1} max={50} value={count} onChange={event => setCount(Math.max(1, Math.min(50, Number(event.target.value) || 1)))} className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground" />
					</label>
					<fieldset className="col-span-2">
						<legend className="mb-1.5 text-xs text-muted-foreground">题型</legend>
						<div className="flex flex-wrap gap-x-4 gap-y-2">
							{["复述题", "简答题", "选择题", "推导题", "应用题"].map(value => <label key={value} className="flex items-center gap-1.5 text-xs text-foreground">
								<input type="checkbox" checked={types.includes(value)} onChange={() => toggleType(value)} className="accent-primary" />{value}
							</label>)}
						</div>
					</fieldset>
					<label className="col-span-2 text-xs text-muted-foreground">侧重（可选）
						<input value={focus} onChange={event => setFocus(event.target.value)} placeholder="例如：概念边界、刚才用到的极限定义" className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" />
					</label>
				</div>
			)}
			{error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
			<div className="mt-5 flex justify-end gap-2">
				<button type="button" disabled={busy} onClick={close} className="rounded-sm px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50">取消</button>
				<button type="button" disabled={busy || (kind === "explanation" && !question.trim()) || (kind === "practice" && types.length === 0)} onClick={() => void submit()} className="flex items-center gap-1.5 rounded-sm border border-border bg-accent px-3 py-1.5 text-xs text-foreground disabled:opacity-50">
					{busy && <LoaderCircleIcon className="size-3 animate-spin" />}{busy ? "创建中…" : kind === "practice" ? "生成练习分支" : "创建并提问"}
				</button>
			</div>
		</HostDialog>
	);
}
