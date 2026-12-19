"use client";
import { useEffect, useState } from "react";
import { notifySettingsSaved } from "@/components/settings-signal";
import { SettingsRow } from "./controls";
interface Status { available: boolean; message: string }
export function HarnessConnections() {
	const [status, setStatus] = useState<{ codex: Status; claudeDesktop: Status; deepseekHarness: Status } | null>(null);
	const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
	const refresh = async () => {
		setBusy(true); setError(null);
		try { const res = await fetch("/api/harness-connections", { cache: "no-store" }); if (!res.ok) throw new Error("无法读取本地连接状态。"); setStatus(await res.json()); notifySettingsSaved("keys"); }
		catch (cause) { setError(cause instanceof Error ? cause.message : "刷新连接失败。"); } finally { setBusy(false); }
	};
	useEffect(() => { void refresh(); }, []);
	return <div className="space-y-2">
		{([ ["Codex", status?.codex], ["Claude Desktop", status?.claudeDesktop], ["DeepSeek Harness", status?.deepseekHarness] ] as const).map(([label, value]) => <SettingsRow key={label} label={label} hint={value?.message ?? "正在读取本地连接…"}>
			<span className={value?.available ? "text-xs text-success" : "text-xs text-muted-foreground"}>{value?.available ? "可用" : "未连接"}</span>
		</SettingsRow>)}
		<div className="flex items-center gap-3 px-1"><button type="button" disabled={busy} onClick={() => void refresh()} className="rounded border border-border px-2 py-1 text-xs disabled:opacity-40">{busy ? "正在刷新…" : "刷新连接"}</button>
			<span className="text-[11px] text-muted-foreground">请在现有模型选择器中选择已连接的模型。</span></div>
		{error && <p role="alert" className="text-xs text-destructive">{error}</p>}
	</div>;
}
