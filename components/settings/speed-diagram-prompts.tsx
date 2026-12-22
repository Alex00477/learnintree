"use client";

import { useState } from "react";
import type { AgentSettings } from "@/src/core";
import { MERMAID_DIAGRAM_PROMPT, SVG_DIAGRAM_PROMPT } from "@/src/core/diagram-guidance";
import { Button } from "@/components/ui/button";
import { SettingsSegmentedControl } from "./controls";

type Style = "svg" | "mermaid";

export function SpeedDiagramPrompts({ agent, onSectionChange }: {
	agent: AgentSettings | undefined;
	onSectionChange: (next: AgentSettings, confirms?: (stored: AgentSettings) => boolean) => boolean | Promise<boolean>;
}) {
	const settings = agent?.diagramGuidance ?? {};
	const style: Style = settings.style ?? "svg";
	const [editing, setEditing] = useState<Style | null>(null);
	const [draft, setDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(false);
	const defaultText = (value: Style) => value === "svg" ? SVG_DIAGRAM_PROMPT : MERMAID_DIAGRAM_PROMPT;
	const storedText = (value: Style) => value === "svg" ? settings.svgPrompt : settings.mermaidPrompt;

	async function select(nextStyle: Style) {
		if (busy) return;
		setBusy(true); setError(false);
		try {
			const next = { ...agent, diagramGuidance: { ...settings, style: nextStyle } };
			if (!await onSectionChange(next, stored => stored.diagramGuidance?.style === nextStyle)) setError(true);
		} catch { setError(true); } finally { setBusy(false); }
	}

	function openEditor(value: Style) {
		setEditing(value); setDraft(storedText(value) ?? defaultText(value)); setError(false);
	}

	async function save() {
		if (!editing || busy) return;
		const selected = editing;
		const key = selected === "svg" ? "svgPrompt" : "mermaidPrompt";
		const value = draft === defaultText(selected) ? undefined : draft;
		const nextGuidance = { ...settings, style };
		if (selected === "svg") {
			if (value === undefined) delete nextGuidance.svgPrompt; else nextGuidance.svgPrompt = value;
		} else {
			if (value === undefined) delete nextGuidance.mermaidPrompt; else nextGuidance.mermaidPrompt = value;
		}
		setBusy(true); setError(false);
		try {
			const next = { ...agent, diagramGuidance: nextGuidance };
			if (await onSectionChange(next, stored => stored.diagramGuidance?.[key] === value)) setEditing(null);
			else setError(true);
		} catch { setError(true); } finally { setBusy(false); }
	}

	return <div data-testid="speed-diagram-prompts" className="flex flex-col gap-2">
		<p className="text-xs text-muted-foreground">仅用于速学模式讲解插图。SVG 为默认方案，原有 Mermaid 讲解设定保留为另一方案；计划图始终使用原有 Mermaid 方式。</p>
		<SettingsSegmentedControl label="速学讲解绘图提示词" testidPrefix="speed-diagram-style" disabled={busy}
			options={[{ value: "svg", label: "SVG 新设定" }, { value: "mermaid", label: "Mermaid 原设定" }]} value={style} onChange={next => void select(next)} />
		<div className="flex items-center gap-2">
			<Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => openEditor(style)}>编辑当前提示词</Button>
			{error && <span role="alert" className="text-xs text-destructive">保存失败，请重试。</span>}
		</div>
		{editing && <div className="flex flex-col gap-2 rounded-md border border-border/70 p-3">
			<label htmlFor="speed-diagram-prompt-editor" className="text-xs font-medium">{editing === "svg" ? "SVG 讲解绘图提示词" : "原 Mermaid 讲解绘图提示词"}</label>
			<textarea id="speed-diagram-prompt-editor" aria-label="速学绘图提示词文本" value={draft} onChange={event => setDraft(event.target.value)} rows={12} disabled={busy}
				className="min-h-52 w-full resize-y rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring" />
			<div className="flex justify-end gap-2">
				<Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => { setEditing(null); setError(false); }}>取消</Button>
				<Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => setDraft(defaultText(editing))}>恢复默认文本</Button>
				<Button type="button" size="xs" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存提示词"}</Button>
			</div>
		</div>}
	</div>;
}
