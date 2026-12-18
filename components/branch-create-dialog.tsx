"use client";

import { useEffect, useState } from "react";
import { HostDialog } from "@/components/host-dialog";
import type { PracticeBranchSettings, PracticeQuestionGroup } from "@/src/core";
import { LoaderCircleIcon, PlusIcon, Trash2Icon } from "lucide-react";

const QUESTION_TYPES = ["复述题", "简答题", "选择题", "推导题", "应用题"];
const DIFFICULTIES = [
	{ value: "easy", label: "简单" },
	{ value: "medium", label: "中等" },
	{ value: "hard", label: "困难" },
];
const DEFAULT_GROUP: PracticeQuestionGroup = { count: 5, types: ["复述题", "简答题"], difficulty: "medium" };

function openingPrompt(groups: PracticeQuestionGroup[]): string {
	const lines = groups.map((group, index) => {
		const level = DIFFICULTIES.find(item => item.value === group.difficulty)?.label ?? group.difficulty;
		const focus = group.focus?.trim() ? `，侧重：${group.focus.trim()}` : "";
		return `第${index + 1}组：${group.count}道，难度${level}，题型为${group.types.join("、")}${focus}`;
	});
	return `请根据当前对话内容，按下面的题组安排生成练习。每组按指定数量和题型出题；复述题请让我先用自己的话讲解，等我作答后再给解答和反馈。\n${lines.join("\n")}`;
}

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
	const [groups, setGroups] = useState<PracticeQuestionGroup[]>([{ ...DEFAULT_GROUP, types: [...DEFAULT_GROUP.types] }]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setGroups([{ ...DEFAULT_GROUP, types: [...DEFAULT_GROUP.types] }]);
		setBusy(false);
		setError(null);
	}, [chatId, sourceMessageId]);

	const close = () => { if (!busy) onClose(); };
	const updateGroup = (index: number, update: Partial<PracticeQuestionGroup>) => {
		setGroups(current => current.map((group, at) => at === index ? { ...group, ...update } : group));
	};
	const toggleType = (index: number, type: string) => {
		setGroups(current => current.map((group, at) => at !== index ? group : {
			...group,
			types: group.types.includes(type) ? group.types.filter(value => value !== type) : [...group.types, type],
		}));
	};
	const submit = async () => {
		if (busy) return;
		if (groups.some(group => group.types.length === 0)) { setError("每组至少选择一种题型。"); return; }
		const questionGroups = groups.map(group => ({ ...group, focus: group.focus?.trim() || undefined }));
		const practice: PracticeBranchSettings = { questionGroups };
		const question = openingPrompt(questionGroups);
		setBusy(true); setError(null);
		try {
			const created = await fetch(`/api/chats/${encodeURIComponent(chatId)}/branches`, {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ kind: "practice", sourceMessageId: sourceMessageId ?? undefined, question, practice }),
			});
			const result = await created.json() as { id?: string; error?: string };
			if (!created.ok || !result.id) throw new Error(result.error ?? "无法创建练习分支。");
			const started = await fetch("/api/chat", {
				method: "POST", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ chatId: result.id, input: { type: "continue" } }),
			});
			if (started.ok) void started.body?.cancel();
			onCreated(result.id);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "创建练习分支失败。");
			setBusy(false);
		}
	};

	const questionCount = groups.reduce((total, group) => total + group.count, 0);
	return (
		<HostDialog open={sourceMessageId !== null} onClose={close} aria-labelledby="branch-create-title"
			frame={<div className="flex max-h-[min(82vh,52rem)] w-[48rem] max-w-[calc(100vw-2rem)] flex-col rounded-xl border bg-card p-5 shadow-xl" data-testid="branch-create-dialog" />}>
			<div className="flex items-center gap-2">
				<h2 id="branch-create-title" className="text-sm font-semibold">设置练习题组</h2>
				<span className="ml-auto text-xs text-muted-foreground">共 {questionCount} 道题</span>
			</div>
			<div className="mt-4 min-h-0 space-y-3 overflow-y-auto pr-1">
				{groups.map((group, index) => (
					<section key={index} className="rounded-lg border border-border/70 bg-background/50 p-3" data-testid="practice-question-group">
						<div className="mb-3 flex items-center gap-2">
							<h3 className="text-xs font-medium">第 {index + 1} 组</h3>
							{groups.length > 1 && <button type="button" disabled={busy} aria-label={`删除第 ${index + 1} 组`} onClick={() => setGroups(current => current.filter((_, at) => at !== index))}
								className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><Trash2Icon className="size-3.5" /></button>}
						</div>
						<div className="grid grid-cols-2 gap-3">
							<label className="text-xs text-muted-foreground">题目数量
								<input type="number" min={1} max={50} value={group.count} onChange={event => updateGroup(index, { count: Math.max(1, Math.min(50, Number(event.target.value) || 1)) })}
									className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" />
							</label>
							<label className="text-xs text-muted-foreground">难度
								<select value={group.difficulty} onChange={event => updateGroup(index, { difficulty: event.target.value })}
									className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
									{DIFFICULTIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
								</select>
							</label>
						</div>
						<fieldset className="mt-3">
							<legend className="mb-2 text-xs text-muted-foreground">题型（可多选）</legend>
							<div className="flex flex-wrap gap-x-4 gap-y-2">
								{QUESTION_TYPES.map(type => <label key={type} className="flex items-center gap-1.5 text-xs text-foreground">
									<input type="checkbox" checked={group.types.includes(type)} onChange={() => toggleType(index, type)} className="accent-primary" />{type}
								</label>)}
							</div>
						</fieldset>
						<label className="mt-3 block text-xs text-muted-foreground">侧重（可选）
							<input value={group.focus ?? ""} onChange={event => updateGroup(index, { focus: event.target.value })} placeholder="例如：概念边界、刚才用到的极限定义"
								className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground" />
						</label>
					</section>
				))}
			</div>
			<button type="button" disabled={busy || groups.length >= 16} onClick={() => setGroups(current => [...current, { count: 1, types: ["简答题"], difficulty: "medium" }])}
				className="mt-3 flex items-center gap-1.5 self-start rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50">
				<PlusIcon className="size-3.5" />添加题组
			</button>
			{error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
			<div className="mt-4 flex justify-end gap-2 border-t border-border/60 pt-3">
				<button type="button" disabled={busy} onClick={close} className="rounded-sm px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50">取消</button>
				<button type="button" disabled={busy || groups.some(group => !group.types.length)} onClick={() => void submit()} className="flex items-center gap-1.5 rounded-sm border border-border bg-accent px-3 py-1.5 text-xs text-foreground disabled:opacity-50">
					{busy && <LoaderCircleIcon className="size-3 animate-spin" />}{busy ? "创建中…" : "生成练习分支"}
				</button>
			</div>
		</HostDialog>
	);
}
