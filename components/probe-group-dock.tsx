"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { QuestionDockBar } from "@/components/question-dock";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { CONFIDENCE_COLORS, confidenceRailStyle } from "@/components/confidence-rail";
import { cn } from "@/lib/utils";
import { parseProbeGroupAnswerData, parseProbeGroupInput, validateProbeGroupAnswers, PROBE_UNDERSTANDING_STOPS, type ProbeGroupAnswer, type ProbeGroupDraftAnswer, type ProbeGroupInput } from "@/src/core";

function normalizedDraft(count: number, draft?: ProbeGroupDraftAnswer[]): ProbeGroupDraftAnswer[] {
	return Array.from({ length: count }, (_, index) => ({
		understanding: draft?.[index]?.understanding ?? null,
		note: draft?.[index]?.note ?? "",
	}));
}

function snapUnderstanding(value: number): ProbeGroupDraftAnswer["understanding"] {
	return PROBE_UNDERSTANDING_STOPS.reduce((best, candidate) =>
		Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best, PROBE_UNDERSTANDING_STOPS[0]);
}

export function ProbeGroupDock({
	toolCallId, input, expanded, onExpand, ready, preparing = false, initialDraft, onSaveDraft, onPrepareSubmission, onEscape,
}: {
	toolCallId: string;
	input: ProbeGroupInput;
	expanded: boolean;
	onExpand: () => void;
	ready: boolean;
	preparing?: boolean;
	initialDraft?: ProbeGroupDraftAnswer[];
	onSaveDraft?: (draft: ProbeGroupDraftAnswer[]) => void;
	onPrepareSubmission: (capture: () => ProbeGroupAnswer[], isCurrent: () => boolean) => void;
	onEscape?: () => void;
}) {
	const [draft, setDraft] = useState(() => normalizedDraft(input.questions.length, initialDraft));
	const draftRef = useRef(draft);
	const currentCallRef = useRef(toolCallId);
	currentCallRef.current = toolCallId;

	const update = (index: number, patch: Partial<ProbeGroupDraftAnswer>) => {
		const next = draftRef.current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item);
		draftRef.current = next;
		setDraft(next);
		onSaveDraft?.(next);
	};
	const complete = draft.length === input.questions.length && draft.every(item => item.understanding !== null);
	const submit = () => {
		if (!complete || !ready || preparing) return;
		const callId = toolCallId;
		onSaveDraft?.(draftRef.current);
		onPrepareSubmission(
			() => draftRef.current.map((item, index) => ({ index: index + 1, understanding: item.understanding!, ...(item.note.trim() ? { note: item.note.trim() } : {}) })),
			() => currentCallRef.current === callId,
		);
	};

	if (!expanded) return <QuestionDockBar toolName="ask_user_question" toolLabel="理解度调研" question={String(input.questions.length) + " 道开放题"} onExpand={onExpand} />;

	return (
		<div data-testid="probe-group-dock" className="max-h-[55dvh] overflow-y-auto px-4 py-3">
			<div className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">理解度调研 · {input.questions.length} 题</div>
			<div className="space-y-4">
				{input.questions.map((question, index) => {
					const item = draft[index] ?? { understanding: null, note: "" };
					const value = item.understanding ?? 50;
					const selectedIndex = Math.max(0, PROBE_UNDERSTANDING_STOPS.indexOf(value as (typeof PROBE_UNDERSTANDING_STOPS)[number]));
					return (
						<section key={String(toolCallId) + "-" + index} className="rounded-xl border bg-background/60 p-3" data-probe-group-question={index + 1}>
							<div className="mb-2 text-sm font-medium"><span className="mr-2 text-xs text-muted-foreground">{index + 1}.</span><ToolContentResponse>{question}</ToolContentResponse></div>
							<label className="mb-2 block text-xs font-medium text-muted-foreground">理解度</label>
							<div className="flex items-center gap-3">
								<div className="relative h-5 min-w-0 flex-1 px-2">
									<div aria-hidden className={cn("pointer-events-none absolute inset-x-2 top-1/2 h-1.5 -translate-y-1/2 rounded-full border border-border", item.understanding === null ? "bg-muted" : "")} style={item.understanding === null ? undefined : confidenceRailStyle(value)} />
									<input
										type="range"
										min={0}
										max={100}
										step={1}
										value={value}
										aria-label={"第 " + (index + 1) + " 题理解度"}
										aria-valuetext={item.understanding === null ? "尚未选择" : String(item.understanding) + "%"}
										data-testid={"probe-group-slider-" + (index + 1)}
										onChange={event => update(index, { understanding: snapUnderstanding(Number(event.target.value)) })}
										onKeyDown={event => {
											const current = item.understanding === null ? 2 : selectedIndex;
											const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? Math.min(PROBE_UNDERSTANDING_STOPS.length - 1, current + 1)
												: event.key === "ArrowLeft" || event.key === "ArrowDown" ? Math.max(0, current - 1)
													: event.key === "Home" ? 0 : event.key === "End" ? PROBE_UNDERSTANDING_STOPS.length - 1 : -1;
											if (next < 0) return;
											event.preventDefault();
											update(index, { understanding: PROBE_UNDERSTANDING_STOPS[next]! });
										}}
										style={{ color: item.understanding === null ? "transparent" : CONFIDENCE_COLORS[selectedIndex] }}
										className="absolute inset-0 h-5 w-full cursor-pointer appearance-none bg-transparent outline-none [&::-webkit-slider-runnable-track]:h-5 [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-current [&::-moz-range-track]:h-5 [&::-moz-range-track]:bg-transparent [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-current"
									/>
								</div>
								<span className="w-[5ch] shrink-0 text-center font-mono text-sm tabular-nums text-muted-foreground">{item.understanding === null ? "未选择" : String(item.understanding) + "%"}</span>
							</div>
							<div className="mb-3 flex justify-between text-[11px] text-muted-foreground"><span>完全不懂</span><span>能解释并应用</span></div>
							<textarea
								value={item.note}
								aria-label={"第 " + (index + 1) + " 题补充说明"}
								placeholder="补充说明（选填）"
								onChange={event => update(index, { note: event.target.value })}
								onKeyDown={event => { if (event.key === "Escape") onEscape?.(); }}
								rows={2}
								className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
							/>
						</section>
					);
				})}
			</div>
			<div className="mt-3 flex justify-end">
				<Button type="button" disabled={!complete || !ready || preparing} onClick={submit} data-testid="probe-group-submit">
					{preparing ? "准备中…" : "提交调研"}
				</Button>
			</div>
		</div>
	);
}

export function ProbeGroupAnsweredCard({ input, output }: { input: unknown; output: unknown }) {
	const group = parseProbeGroupInput(input);
	const answer = parseProbeGroupAnswerData(output);
	const dismissed = typeof output === "object" && output !== null && (output as { dismissed?: unknown }).dismissed === true;
	if (!group || (!dismissed && (!answer || validateProbeGroupAnswers(group.questions, answer.answers) !== null))) {
		return <div className="my-3 rounded-xl border bg-card p-3 text-sm text-muted-foreground">理解度调研记录暂不可显示。</div>;
	}
	return (
		<div data-testid="probe-group-answered-card" className="my-3 rounded-xl border bg-card p-3">
			<div className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">理解度调研 · {dismissed ? "已跳过" : group.questions.length + " 题"}</div>
			<div className="space-y-3">
				{group.questions.map((question, index) => {
					const row = answer?.answers[index];
					return <div key={index} className="border-l-2 border-primary/30 pl-3">
						<div className="text-sm font-medium"><ToolContentResponse>{question}</ToolContentResponse></div>
						{row && <div className="mt-1 text-xs text-muted-foreground">理解度：{row.understanding}%</div>}
						{row?.note && <div className="mt-1 whitespace-pre-wrap text-sm">{row.note}</div>}
					</div>;
				})}
			</div>
		</div>
	);
}
