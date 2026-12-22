"use client";

import { createContext, useContext, type RefObject } from "react";
import type { UserSettings } from "@/src/core";

export const DialogContext = createContext<{ open: (section?: string, row?: string) => void }>({ open: () => {} });

export interface SettingsWriteOrder {
	issued: number;
	acknowledged: number;
	disclosureSave?: Promise<void>;
	record?: UserSettings;
	fileAccessError?: string | null;
	pendingWrites: number;
	promptDeletion?: Promise<void>;
	listeners: Set<(record: UserSettings, fileAccessError: string | null) => void>;
}

export function newWriteOrder(): SettingsWriteOrder {
	return { issued: 0, acknowledged: 0, pendingWrites: 0, listeners: new Set() };
}

export const WriteOrderContext = createContext<RefObject<SettingsWriteOrder> | null>(null);

export function useSettingsDialog() {
	return useContext(DialogContext);
}
