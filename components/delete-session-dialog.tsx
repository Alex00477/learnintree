"use client";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { HostDialog } from "@/components/host-dialog";
import type { ChatListItem, FolderDeletionScope } from "@/src/core";

export interface DeleteDialogCopy { label: string; testid: string; heading: string; body: string }
export const SESSION_DELETE_COPY: DeleteDialogCopy = {
	label: "Delete session", testid: "delete-session-dialog", heading: "Delete session?",
	body: "This permanently removes this conversation, its messages, and background jobs. Other branches keep their own context and are not deleted. This cannot be undone.",
};
export function folderDeleteCopy(input: { sessions: number; subfolders: number; notes: number; parentName: string | null }): DeleteDialogCopy {
	return { label: "Delete folder", testid: "delete-folder-dialog", heading: "Delete folder?",
		body: `This permanently removes the folder, ${input.subfolders} subfolders, and ${input.sessions} conversations inside, including their messages and background jobs. This cannot be undone.` };
}
export function DeleteSessionBody({ chat, busy, failure, onClose, onRun, renderFrame, copy = SESSION_DELETE_COPY }: {
	chat: Pick<ChatListItem, "id" | "title">; busy: boolean; failure: { code: string; error: string } | null;
	onClose: () => void; onRun: () => void; renderFrame?: (frame: ReactElement<{ children: ReactNode }>) => ReactNode; copy?: DeleteDialogCopy;
}) {
	const frame = <div role="dialog" aria-modal="true" aria-label={copy.label} data-testid={copy.testid}
		className="w-[32rem] max-w-[calc(100vw-2rem)] rounded-xl border bg-card p-5 shadow-xl">
		<h2 className="text-sm font-semibold text-destructive">{copy.heading}</h2>
		<p className="mt-1.5 text-sm font-medium">{chat.title}</p>
		<p className="mt-2 text-sm text-muted-foreground">{copy.body}</p>
		{failure && <div role="alert" className="mt-3 text-xs text-destructive">{failure.error}</div>}
		<div className="mt-4 flex justify-end gap-2">
			<button type="button" data-testid="delete-cancel" onClick={onClose} disabled={busy} className="rounded-sm px-3 py-1.5 text-xs text-muted-foreground disabled:opacity-40">Cancel</button>
			<button type="button" data-testid="delete-confirm" onClick={onRun} disabled={busy} className="rounded-sm border border-destructive/50 bg-destructive/10 px-3 py-1.5 text-xs text-destructive disabled:opacity-40">{busy ? "Deleting…" : failure ? "Try again" : "Delete"}</button>
		</div>
	</div>;
	return renderFrame ? renderFrame(frame) : frame;
}
function ConfirmDeletion({ item, url, payload, copy, onClose, onDeleted, onStale }: {
	item: Pick<ChatListItem, "id" | "title"> | null; url: string; payload?: unknown; copy?: DeleteDialogCopy;
	onClose: () => void; onDeleted: (body: { deletedChatIds?: string[] }) => void; onStale?: (message: string) => void;
}) {
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useState<{ code: string; error: string } | null>(null);
	useEffect(() => { setBusy(false); setFailure(null); }, [item?.id]);
	if (!item) return null;
	const run = async () => {
		if (busy) return;
		setBusy(true); setFailure(null);
		try {
			const res = await fetch(url, { method: "DELETE", ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}) });
			const body = await res.json() as { error?: string; code?: string; deletedChatIds?: string[] };
			if (!res.ok) {
				if (onStale && (body.code === "folder_scope_changed" || body.code === "not_found")) { onStale(body.error ?? "The folder changed. Review it again."); return; }
				throw Object.assign(new Error(body.error ?? `Delete failed (${res.status})`), { code: body.code });
			}
			onDeleted(body);
		} catch (cause) {
			setFailure({ code: (cause as { code?: string }).code ?? "error", error: cause instanceof Error ? cause.message : "Delete failed. Try again." }); setBusy(false);
		}
	};
	return <DeleteSessionBody chat={item} busy={busy} failure={failure} onClose={onClose} onRun={() => void run()} copy={copy}
		renderFrame={frame => <HostDialog open frame={frame} onClose={() => { if (busy) return "blocked"; onClose(); return "closed"; }} backdropProps={{ className: "fixed inset-0 z-50 flex items-center justify-center bg-background/80" }}>{frame.props.children}</HostDialog>} />;
}
export function DeleteSessionDialog({ chat, onClose, onDeleted }: { chat: Pick<ChatListItem, "id" | "title"> | null; onClose: () => void; onDeleted: (id: string) => void }) {
	return <ConfirmDeletion item={chat} url={`/api/chats/${chat?.id ?? ""}`} onClose={onClose} onDeleted={() => { if (chat) onDeleted(chat.id); }} />;
}
export function DeleteFolderDialog({ folder, onClose, onDeleted, onStale }: {
	folder: { id: string; name: string; copy: DeleteDialogCopy; scope: FolderDeletionScope } | null;
	onClose: () => void; onDeleted: (result: { deletedChatIds: string[] }) => void; onStale: (message: string) => void;
}) {
	return <ConfirmDeletion item={folder ? { id: folder.id, title: folder.name } : null} url={`/api/sources/folders/${encodeURIComponent(folder?.id ?? "")}`}
		payload={folder?.scope} copy={folder?.copy} onClose={onClose} onStale={onStale} onDeleted={body => onDeleted({ deletedChatIds: body.deletedChatIds ?? [] })} />;
}
