"use client";
import { useEffect, useState } from "react";
import { notifySettingsSaved } from "@/components/settings-signal";
import { SettingsRow } from "./controls";
interface Status { available: boolean; message: string }
export function HarnessConnections() {
	const [status, setStatus] = useState<{ codex: Status; deepseekHarness: Status } | null>(null);
	const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
	const refresh = async () => {
		setBusy(true); setError(null);
		try { const res = await fetch("/api/harness-connections", { cache: "no-store" }); if (!res.ok) throw new Error("Could not read local connection status."); setStatus(await res.json()); notifySettingsSaved("keys"); }
		catch (cause) { setError(cause instanceof Error ? cause.message : "Connection refresh failed."); } finally { setBusy(false); }
	};
	useEffect(() => { void refresh(); }, []);
	return <div className="space-y-2">
		{([ ["Codex", status?.codex], ["DeepSeek Harness", status?.deepseekHarness] ] as const).map(([label, value]) => <SettingsRow key={label} label={label} hint={value?.message ?? "Reading local connection…"}>
			<span className={value?.available ? "text-xs text-success" : "text-xs text-muted-foreground"}>{value?.available ? "Available" : "Not connected"}</span>
		</SettingsRow>)}
		<div className="flex items-center gap-3 px-1"><button type="button" disabled={busy} onClick={() => void refresh()} className="rounded border border-border px-2 py-1 text-xs disabled:opacity-40">{busy ? "Refreshing…" : "Refresh connections"}</button>
			<span className="text-[11px] text-muted-foreground">Choose connected models in the existing model picker.</span></div>
		{error && <p role="alert" className="text-xs text-destructive">{error}</p>}
	</div>;
}
