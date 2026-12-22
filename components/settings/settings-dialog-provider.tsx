"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useInteractionLayers } from "@/components/interaction-layers";
import type { CloseOutcome } from "@/components/interaction-layers";
import { DialogContext, WriteOrderContext, newWriteOrder } from "./settings-context";
import { ChatGPTUIProvider } from "./chatgpt-connection.tsx";
import { NativeSubscriptionUIProvider } from "./subscription-connections.tsx";
import { SettingsDialogShell } from "./settings-dialog-body.tsx";

type SectionId = "keys" | "agent" | "appearance" | "keyboard" | "general" | "plugins" | "core-plugins" | string;

/** AppShell-level mount for sidebar and keyboard settings entry points. */
export function SettingsDialogProvider({ children }: { children: ReactNode }) {
	const interactions = useInteractionLayers();
	const layerId = useId();
	const writeOrder = useRef(newWriteOrder());
	const [show, setShow] = useState(false);
	const [landOn, setLandOn] = useState<SectionId>("keys");
	const [landOnRow, setLandOnRow] = useState<string | null>(null);
	const [navigationRequest, setNavigationRequest] = useState(0);
	const open = useCallback((section?: string, row?: string) => {
		if (interactions.getLayer(layerId) && interactions.popTo(layerId) !== "closed") return;
		interactions.invalidateOpening();
		setNavigationRequest(request => request + 1);
		setLandOn(section || "keys");
		setLandOnRow(row ?? null);
		setShow(true);
	}, [interactions, layerId]);
	const close = useCallback((): CloseOutcome => { setShow(false); return "closed"; }, []);
	useEffect(() => window.lh?.onOpenSettings?.(section => open(section)), [open]);
	useEffect(() => {
		const onPluginSettings = (event: Event) => {
			const pluginId: unknown = (event as CustomEvent<unknown>).detail;
			if (typeof pluginId === "string") open("plugin:" + pluginId);
		};
		window.addEventListener("lh:open-plugin-settings", onPluginSettings);
		return () => window.removeEventListener("lh:open-plugin-settings", onPluginSettings);
	}, [open]);
	return <ChatGPTUIProvider><NativeSubscriptionUIProvider>
		<WriteOrderContext.Provider value={writeOrder}><DialogContext.Provider value={{ open }}>
			{children}
			{show && <SettingsDialogShell
				onClose={close} initialSection={landOn} initialRow={landOnRow}
				navigationRequest={navigationRequest} layerId={layerId}
			/>}
		</DialogContext.Provider></WriteOrderContext.Provider>
	</NativeSubscriptionUIProvider></ChatGPTUIProvider>;
}

