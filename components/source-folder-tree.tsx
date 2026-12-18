"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
export const SOURCE_DRAG_TYPE = "application/x-learnharness-source";
const DRAG_TYPE = SOURCE_DRAG_TYPE;
const RowEditing = createContext<((editing: boolean) => void) | null>(null);

/** Keep the existing row as the drag surface, not the editor. A transient,
 * fixed-position preview carries only the icon/name, never the row's columns. */
export function SourceDragRow({ kind, id, name, enabled, children, ...props }: HTMLAttributes<HTMLDivElement> & {
	kind: "source" | "folder"; id: string; name: string; enabled: boolean; children: ReactNode;
}) {
	const [editing, setEditing] = useState(false);
	return <RowEditing.Provider value={setEditing}>
		<div {...props} data-source-drag-row={id} draggable={enabled && !editing}
			onDragStart={(event) => {
				if (!enabled || editing || (event.target as Element).closest('input:not([type="checkbox"]),textarea,[contenteditable="true"]')) { event.preventDefault(); return; }
				event.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind, id }));
				event.dataTransfer.effectAllowed = "move";
				const preview = event.currentTarget.ownerDocument.createElement("div");
				preview.dataset.sourceDragPreview = "";
				preview.className = "pointer-events-none fixed z-50 flex w-max max-w-72 items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1 text-sm font-medium text-foreground shadow-md";
				preview.style.left = `${event.clientX - 12}px`;
				preview.style.top = `${event.clientY - 12}px`;
				preview.style.fontFamily = getComputedStyle(event.currentTarget).fontFamily;
				const icon = event.currentTarget.querySelector("[data-source-icon] svg")?.cloneNode(true);
				if (icon) preview.appendChild(icon);
				const label = preview.ownerDocument.createElement("span");
				label.className = "truncate"; label.textContent = name; preview.appendChild(label);
				preview.ownerDocument.body.appendChild(preview);
				event.dataTransfer.setDragImage(preview, 12, 12);
				requestAnimationFrame(() => preview.remove());
			}}>{children}</div>
	</RowEditing.Provider>;
}

/** Inline rename/create control shared by session and source-folder rows. */
export function EditableSourceName({ name, initiallyEditing = false, inputClassName, onCancel, onSave }: {
	name: string;
	initiallyEditing?: boolean;
	inputClassName?: string;
	onCancel: () => void;
	onSave: (name: string) => Promise<unknown>;
}) {
	const setRowEditing = useContext(RowEditing);
	const [value, setValue] = useState(name);
	const [saving, setSaving] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const finished = useRef(false);

	useLayoutEffect(() => {
		if (!initiallyEditing) return;
		setRowEditing?.(true);
		inputRef.current?.focus();
		inputRef.current?.select();
		return () => setRowEditing?.(false);
	}, [initiallyEditing, setRowEditing]);

	const cancel = () => {
		if (finished.current || saving) return;
		finished.current = true;
		onCancel();
	};
	const save = async () => {
		if (finished.current || saving) return;
		const next = value.trim();
		if (!next || next === name) { cancel(); return; }
		setSaving(true);
		try {
			await onSave(next);
			finished.current = true;
		} finally {
			setSaving(false);
		}
	};

	return <input
		ref={inputRef}
		autoFocus={initiallyEditing}
		value={value}
		aria-label={name ? `Rename ${name}` : "New folder name"}
		className={cn("min-w-0 flex-1 bg-transparent outline-none", inputClassName)}
		disabled={saving}
		onClick={(event) => event.stopPropagation()}
		onChange={(event) => setValue(event.target.value)}
		onBlur={() => { void save(); }}
		onKeyDown={(event) => {
			event.stopPropagation();
			if (event.key === "Enter") { event.preventDefault(); void save(); }
			else if (event.key === "Escape") { event.preventDefault(); cancel(); }
		}}
	/>;
}
