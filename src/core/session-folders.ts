import { fuzzyScore } from "./fuzzy.ts";
import { placementOf, type SourceDirectory, type SourceFolder, type SourceOrganization } from "./source-organization.ts";

/**
 * Session-sidebar views over the ONE shared source organization
 * (folders + source placements; core/source-organization.ts). Pure and
 * browser-safe: these only read the organization, never write it. Each view
 * decides which sources it shows; the organization itself stays upstream.
 */

export interface SidebarSession {
	id: string;
	title: string;
	updatedAt: string;
}

export type SessionTreeNode<T extends SidebarSession> =
	| { type: "session"; session: T; score: number }
	| { type: "folder"; folder: SourceFolder; children: SessionTreeNode<T>[]; activity: string | null; score: number };

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * The sidebar's folder tree (approved plan):
 * - sessions sit in their placed folder; unknown/absent placements are unfiled;
 * - folders always sit above sessions at every level (owner, polish round);
 * - outside search, folders order by recent activity (a folder's activity is
 *   its newest visible session, subfolders included), folders without visible
 *   sessions follow A–Z after them; sessions order by recent activity;
 * - while searching, folders still lead; within the folders and within the
 *   sessions each level ranks by best match score (activity breaks ties);
 * - while searching, folders without matching sessions are hidden;
 * - otherwise folders holding no sessions at all show under every type
 *   filter (owner, 2026-11-18); a folder whose sessions the type filter
 *   (`include`) hides is hidden, unless it still leads to a shown folder.
 * `sessions` is every session; `include` is the existing type filter;
 * `query` scores titles exactly like the flat list did.
 */
export function buildSessionTree<T extends SidebarSession>(
	sessions: readonly T[],
	organization: SourceOrganization | undefined,
	options: { query: string; include?: (session: T) => boolean },
): SessionTreeNode<T>[] {
	const query = options.query.trim();
	const folders = organization?.folders ?? [];
	const folderIds = new Set(folders.map((f) => f.id));
	const sessionsByFolder = new Map<string | null, SessionTreeNode<T>[]>();
	const occupied = new Set<string>(); // folders directly holding any session
	for (const session of sessions) {
		const placed = organization ? placementOf(organization, session.id)?.folderId ?? null : null;
		const parent = placed !== null && folderIds.has(placed) ? placed : null;
		if (parent !== null) occupied.add(parent);
		if (options.include && !options.include(session)) continue;
		const score = query ? fuzzyScore(query, session.title) : 0;
		if (score === null) continue;
		const list = sessionsByFolder.get(parent) ?? [];
		list.push({ type: "session", session, score });
		sessionsByFolder.set(parent, list);
	}
	const activityOf = (node: SessionTreeNode<T>) => node.type === "session" ? node.session.updatedAt : node.activity;
	const nameOf = (node: SessionTreeNode<T>) => node.type === "session" ? node.session.title : node.folder.name;
	const idOf = (node: SessionTreeNode<T>) => node.type === "session" ? node.session.id : node.folder.id;
	const compare = (a: SessionTreeNode<T>, b: SessionTreeNode<T>): number => {
		if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
		const aa = activityOf(a), ba = activityOf(b);
		// Folders without visible sessions follow the other folders, A–Z.
		if (aa === null || ba === null) {
			if (aa !== ba) return aa === null ? 1 : -1;
			return collator.compare(nameOf(a), nameOf(b)) || idOf(a).localeCompare(idOf(b));
		}
		if (query && a.score !== b.score) return b.score - a.score;
		return ba.localeCompare(aa) || idOf(a).localeCompare(idOf(b));
	};
	const holdsSessions = (id: string, seen: Set<string>): boolean => occupied.has(id)
		|| folders.some((f) => f.parentId === id && !seen.has(f.id) && holdsSessions(f.id, new Set([...seen, f.id])));
	const build = (parentId: string | null, seen: Set<string>): SessionTreeNode<T>[] => {
		const children: SessionTreeNode<T>[] = [...(sessionsByFolder.get(parentId) ?? [])];
		for (const folder of folders) {
			if (folder.parentId !== parentId || seen.has(folder.id)) continue;
			const within = new Set([...seen, folder.id]);
			const inner = build(folder.id, within);
			let activity: string | null = null;
			let score = 0;
			for (const child of inner) {
				const childActivity = activityOf(child);
				if (childActivity !== null && (activity === null || childActivity > activity)) activity = childActivity;
				if (childActivity !== null) score = Math.max(score, child.score);
			}
			if (activity === null && (query
				|| (holdsSessions(folder.id, within) && !inner.some((child) => child.type === "folder")))) continue;
			children.push({ type: "folder", folder, children: inner, activity, score });
		}
		return children.sort(compare);
	};
	return build(null, new Set());
}

export type SessionTreeRow<T extends SidebarSession> =
	| { type: "session"; session: T; depth: number }
	| { type: "folder"; folder: SourceFolder; depth: number; open: boolean; hasChildren: boolean };

/** Flatten for rendering/keyboard walking: closed folders hide their contents. */
export function flattenSessionTree<T extends SidebarSession>(
	nodes: readonly SessionTreeNode<T>[],
	isOpen: (folderId: string) => boolean,
	depth = 0,
	rows: SessionTreeRow<T>[] = [],
): SessionTreeRow<T>[] {
	for (const node of nodes) {
		if (node.type === "session") { rows.push({ type: "session", session: node.session, depth }); continue; }
		const open = isOpen(node.folder.id);
		rows.push({ type: "folder", folder: node.folder, depth, open, hasChildren: node.children.length > 0 });
		if (open) flattenSessionTree(node.children, isOpen, depth + 1, rows);
	}
	return rows;
}

// ─── Folder subtree helpers ─────────────────────────────────────────────────

/** A folder plus every descendant folder (cycle-safe). */
export function folderAndDescendants(organization: SourceOrganization, id: string): string[] {
	const out = [id];
	const seen = new Set(out);
	for (let i = 0; i < out.length; i++) {
		for (const folder of organization.folders) {
			if (folder.parentId === out[i] && !seen.has(folder.id)) { seen.add(folder.id); out.push(folder.id); }
		}
	}
	return out;
}

export interface FolderDeletionScope {
	parentId: string | null;
	folderIds: string[];
	chatIds: string[];
	noteIds: string[];
}

/** Snapshot the exact folder contents reviewed in the delete confirmation.
 * Chat records are deleted; imported note placements are moved to the parent. */
export function folderDeletionScope(directory: SourceDirectory, id: string): FolderDeletionScope | null {
	const folder = directory.organization.folders.find((entry) => entry.id === id);
	if (!folder) return null;
	const folderIds = folderAndDescendants(directory.organization, id).sort();
	const nested = new Set(folderIds);
	const chatIds: string[] = [];
	const noteIds: string[] = [];
	for (const source of directory.sources) {
		const parent = placementOf(directory.organization, source.id)?.folderId;
		if (!parent || !nested.has(parent)) continue;
		if (source.kind === "chat") chatIds.push(source.id);
		else if (source.kind === "notes") noteIds.push(source.id);
	}
	return {
		parentId: folder.parentId,
		folderIds,
		chatIds: chatIds.sort(),
		noteIds: noteIds.sort(),
	};
}

