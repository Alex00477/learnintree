"use client";

import { useState } from "react";
import { BookOpenTextIcon, CircleHelpIcon, PencilIcon, SaveIcon, Trash2Icon, XIcon } from "lucide-react";

export interface ReplyAnnotationValue {
	summary: string;
	doubt: string;
}

export type ReplyAnnotationsByMessage = Record<string, ReplyAnnotationValue>;

const empty: ReplyAnnotationValue = { summary: "", doubt: "" };

export function ReplyAnnotations({ sessionId, messageId, value, ready, editable = true, onSaved }: {
	sessionId: string;
	messageId: string;
	value?: ReplyAnnotationValue;
	ready?: boolean;
	editable?: boolean;
	onSaved: (messageId: string, value: ReplyAnnotationValue) => void;
}) {
	const saved = value ?? empty;
	const [editing, setEditing] = useState<"summary" | "doubt" | null>(null);
	const [draft, setDraft] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const startEdit = (field: "summary" | "doubt") => {
		if (ready === false) return;
		setError(""); setDraft(saved[field]); setEditing(field);
	};
	const save = async (field: "summary" | "doubt", nextText: string) => {
		if (saving) return;
		setSaving(true); setError("");
		try {
			const response = await fetch(`/api/chats/${encodeURIComponent(sessionId)}/annotations`, {
				method: "PUT", headers: { "content-type": "application/json" },
			body: JSON.stringify({ messageId, [field]: nextText }),
			});
			const body = await response.json().catch(() => null) as { annotation?: ReplyAnnotationValue; error?: string } | null;
			if (!response.ok || !body?.annotation) throw new Error(body?.error ?? "保存批注失败。");
			const next = body.annotation;
			const normalized = { summary: next.summary || "", doubt: next.doubt || "" };
			onSaved(messageId, normalized); setEditing(null); setDraft("");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "保存批注失败。");
		} finally { setSaving(false); }
	};
	const renderNote = (field: "summary" | "doubt", label: string, Icon: typeof BookOpenTextIcon, tone: string) => {
		const text = saved[field];
		if (!text) return null;
		return <section key={field} className={`mt-2 rounded-md border px-3 py-2 ${tone}`} aria-label={`${label}批注`}>
			<div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold">
				<Icon className="size-3.5" aria-hidden />{label}
				<span className="ml-auto inline-flex items-center gap-1">
					{editable && <button type="button" onClick={() => startEdit(field)} disabled={saving} className="rounded p-1 opacity-70 hover:bg-background/70 hover:opacity-100 disabled:opacity-40" aria-label={`编辑${label}`} title={`编辑${label}`}><PencilIcon className="size-3.5" /></button>}
					{editable && <button type="button" onClick={() => void save(field, "")} disabled={saving} className="rounded p-1 opacity-70 hover:bg-background/70 hover:text-destructive hover:opacity-100 disabled:opacity-40" aria-label={`删除${label}`} title={`删除${label}`}><Trash2Icon className="size-3.5" /></button>}
				</span>
			</div>
			{editing === field ? editor(field, label) : <div className="whitespace-pre-wrap text-xs leading-relaxed">{text}</div>}
		</section>;
	};
	function editor(field: "summary" | "doubt", label: string) {
		return <div className="space-y-2">
			<textarea autoFocus value={draft} onChange={event => setDraft(event.target.value)} maxLength={20000} rows={3} aria-label={`${label}批注内容`}
				placeholder={field === "summary" ? "记下这条回复的核心总结…" : "我原来对哪里疑惑？看到这条解释后，什么疑惑突然畅通了？"}
				className="w-full resize-y rounded border border-border/70 bg-background/80 px-2 py-1.5 text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-primary" />
			<div className="flex items-center justify-end gap-2">
				<button type="button" onClick={() => { setEditing(null); setDraft(""); setError(""); }} disabled={saving} className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-background/70 disabled:opacity-40"><XIcon className="size-3" />取消</button>
				<button type="button" onClick={() => void save(field, draft)} disabled={saving || !editable} className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-1 text-[11px] text-foreground hover:bg-primary/20 disabled:opacity-40"><SaveIcon className="size-3" />{saving ? "保存中…" : "保存"}</button>
			</div>
		</div>;
	}
	return <div className="ml-3 mt-2 max-w-3xl text-foreground">
		{renderNote("summary", "我的总结", BookOpenTextIcon, "border-sky-500/25 bg-sky-500/10 text-sky-950 dark:text-sky-100")}
		{renderNote("doubt", "我的疑惑点", CircleHelpIcon, "border-violet-500/25 bg-violet-500/10 text-violet-950 dark:text-violet-100")}
		{editing && !saved[editing] && <section className={`rounded-md border px-3 py-2 ${editing === "summary" ? "border-sky-500/25 bg-sky-500/10 text-sky-950 dark:text-sky-100" : "border-violet-500/25 bg-violet-500/10 text-violet-950 dark:text-violet-100"}`}>
			<div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold">{editing === "summary" ? <BookOpenTextIcon className="size-3.5" /> : <CircleHelpIcon className="size-3.5" />}{editing === "summary" ? "我的总结" : "我的疑惑点"}</div>
			{editor(editing, editing === "summary" ? "总结" : "疑惑点")}
		</section>}
		{!editing && editable && <div className="mt-1 flex items-center gap-3">
			{!saved.summary && <button type="button" disabled={ready === false} onClick={() => startEdit("summary")} className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/75 hover:text-foreground disabled:opacity-40"><BookOpenTextIcon className="size-3" />写总结</button>}
			{!saved.doubt && <button type="button" disabled={ready === false} onClick={() => startEdit("doubt")} className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/75 hover:text-foreground disabled:opacity-40"><CircleHelpIcon className="size-3" />记疑惑点</button>}
		</div>}
		{ready === false && <span role="status" className="ml-3 mt-1 text-[10px] text-muted-foreground">正在读取批注…</span>}
		{error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
	</div>;
}
