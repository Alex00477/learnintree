/**
 * ChatStore — the fs JSON adapter (one file per chat in data/chats/).
 *
 * Implements core/ports.ts ChatStore; the record shapes live in
 * core/contracts.ts (ChatRecord/ChatSummary). Idioms: sync fs, tiny
 * records, id-guarded filenames, JSON with tab indentation. Wired in the
 * composition root (src/server/stores.ts); nothing else constructs it.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import type { ChatStore } from "../core/ports.ts";
import type { ChatBranchKind, ChatRecord, ChatSettings, ChatSummary, ImageSnapshot, PlanTree, PracticeBranchSettings, TurnUsage } from "../core/contracts.ts";
import { CURRENT_CHAT_VERSION } from "../core/contracts.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { branchPathMap, branchTitle } from "../core/branches.ts";
import { activeProblemOf, danglingQuestionOf } from "../core/native-messages.ts";
import { phaseAt3Lh } from "../core/phases.ts";
import { newBranchContextMessage, newUserMessage } from "../core/native-messages.ts";
import { branchPrompt } from "../core/branches.ts";
import { removeLeftoverTemps, writeFileAtomicSync } from "./atomic-write.ts";

type BranchPathCache = { directory: string; paths: Map<string, string> };
export type BranchPathRecord = { id: string; createdAt: string; branch?: ChatRecord["branch"] };
const branchPathGlobal = globalThis as typeof globalThis & { __lhBranchPathCache?: BranchPathCache };

function cacheBranchPaths(chats: readonly Pick<ChatSummary, "id" | "createdAt" | "branch">[]): void {
	branchPathGlobal.__lhBranchPathCache = { directory: PATHS.chats, paths: branchPathMap(chats) };
}

function invalidateBranchPaths(): void {
	delete branchPathGlobal.__lhBranchPathCache;
}

/** Reuse branch numbering computed by the session-list read. Navigation only
 * needs one branch's path; rereading and projecting every transcript here
 * made each cross-branch page transition pay for every saved session. */
export function branchPathForChat(id: string): string | undefined {
	let cached = branchPathGlobal.__lhBranchPathCache;
	if (!cached || cached.directory !== PATHS.chats) {
		cacheBranchPaths(listBranchPathRecords());
		cached = branchPathGlobal.__lhBranchPathCache;
	}
	return cached?.paths.get(id);
}

/** Read only the branch metadata needed by navigation and the tree route.
 * This avoids running phase/question projections for every other session. */
export function listBranchPathRecords(): BranchPathRecord[] {
	try {
		fs.mkdirSync(PATHS.chats, { recursive: true });
		const records = fs.readdirSync(PATHS.chats)
			.filter(file => file.endsWith(".json"))
			.flatMap(file => {
				try {
					const parsed = JSON.parse(fs.readFileSync(path.join(PATHS.chats, file), "utf8")) as Partial<ChatRecord>;
					return typeof parsed.id === "string" && typeof parsed.createdAt === "string"
						? [{ id: parsed.id, createdAt: parsed.createdAt, ...(parsed.branch ? { branch: parsed.branch } : {}) }]
						: [];
				} catch { return []; }
			});
		cacheBranchPaths(records);
		return records;
	} catch {
		return [];
	}
}

function chatFile(id: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid chat id: ${id}`);
	return path.join(/* turbopackIgnore: true */ PATHS.chats, `${id}.json`);
}

/** THE SILENCE LAW (push S6, 2026-10-02): chats-changed announces ONLY
 *  list-SHAPE mutations — createChat, renameChat, deleteChat (below,
 *  each emits post-write). The content writers (saveMessages,
 *  appendTurnUsage, saveSettings, saveTree) are
 *  DELIBERATELY SILENT: saveMessages fires per turn-persist and would
 *  spam the bus, and every list-visible change it causes (title, order,
 *  phase, busy, pendingQuestion) is already announced by turn-started /
 *  turn-settled, which the sidebar refetches on. Silence here is law,
 *  not oversight. */
function newChatId(): string {
	return `chat_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
}

function createChat(title: string, kind?: "practice" | "speed"): ChatRecord {
	const now = new Date().toISOString();
	const record: ChatRecord = {
		id: newChatId(),
		title: title.trim() || "Untitled session",
		createdAt: now,
		updatedAt: now,
		messages: [],
		// Non-default modes carry a marker; absent still reads as teach.
		...(kind ? { kind } : {}),
	};
	fs.mkdirSync(PATHS.chats, { recursive: true });
	writeChat(record);
	emit("chats-changed", {});
	return { ...record, version: CURRENT_CHAT_VERSION }; // the in-memory twin of what landed on disk
}

/** Create a branch as an independent chat record. It copies only the
 * selected history prefix, model settings, and image snapshots. Plan state,
 * usage, and future messages belong to the new record. */
function createBranch(id: string, input: { kind: ChatBranchKind; sourceMessageId?: string; practice?: PracticeBranchSettings; question?: string }): ChatRecord {
	const parent = getChat(id);
	if (!parent) throw new Error(`Chat not found: ${id}`);
	const sourceIndex = input.sourceMessageId ? parent.messages.findIndex((message) => message.id === input.sourceMessageId) : -1;
	if (input.sourceMessageId && sourceIndex < 0) throw new Error("Branch source message not found");
	// Old branch instructions describe the parent's identity, not this branch.
	// Keep the learning transcript, but mint fresh branch context on its first input.
	const messages = (sourceIndex >= 0 ? parent.messages.slice(0, sourceIndex + 1) : parent.messages.slice())
		.filter(message => !(message.role === "custom" && ["branch-context", "plan-block", "graph-context", "side-question", "side-question-told"].includes(message.customType)));
	const rootChatId = parent.branch?.rootChatId ?? parent.id;
	const chats = listChats();
	const siblings = chats.filter((chat) => chat.branch?.parentChatId === parent.id).length;
	const parentPath = branchPathMap(chats).get(parent.id) ?? "";
	const branchPath = parentPath ? `${parentPath}.${siblings + 1}` : String(siblings + 1);
	const now = new Date().toISOString();
	const record: ChatRecord = {
		id: newChatId(),
		title: branchTitle(branchPath, input.kind === "practice" ? "练习题" : input.question ?? "继续解释"),
		createdAt: now,
		updatedAt: now,
		messages,
		...(input.kind === "practice" ? { kind: "practice" as const } : parent.kind === "speed" ? { kind: "speed" as const } : {}),
		settings: parent.settings ? { ...parent.settings, model: parent.settings.model ? { ...parent.settings.model } : undefined } : undefined,
		imageSnapshots: parent.imageSnapshots ? { ...parent.imageSnapshots } : undefined,
		branch: {
			parentChatId: parent.id,
			rootChatId,
			...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
			kind: input.kind,
			createdAt: now,
			...(input.practice ? { practice: input.practice } : {}),
		},
	};
	if (input.question?.trim()) record.messages.push(newBranchContextMessage(branchPrompt(record.branch!), record.branch), newUserMessage(input.question.trim()));
	fs.mkdirSync(PATHS.chats, { recursive: true });
	writeChat(record);
	emit("chats-changed", {});
	return { ...record, version: CURRENT_CHAT_VERSION };
}

/** THE WRITE CHOKE POINT (schema-versioning wave, owner 2026-10-10): every
 *  record persist goes through here and carries the CURRENT version stamp —
 *  lazy migration means existing files only get stamped on their next write.
 *  A future-version guard lives on the read side (getChat). */
function writeChat(record: ChatRecord): void {
	invalidateBranchPaths();
	writeFileAtomicSync(chatFile(record.id), JSON.stringify({ ...record, version: CURRENT_CHAT_VERSION }, null, "\t"), { allowInPlaceFallback: true });
}

function getChat(id: string): ChatRecord | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ chatFile(id), "utf-8"));
	} catch {
		return null;
	}
	// Honest refusal (owner ruling 2026-10-10): a record stamped NEWER than
	// this build (the downgrade scenario) reads as absent, never misparsed —
	// the next read-modify-write must not rewrite what it doesn't understand.
	const v = (parsed as { version?: unknown }).version;
	if (typeof v === "number" && v > CURRENT_CHAT_VERSION) {
		console.error(`[chat ${id}] record stamped with schema version ${v} > ${CURRENT_CHAT_VERSION} — this app build is older; refusing to read it`);
		return null;
	}
	if (parsed && typeof parsed === "object") {
		delete (parsed as Record<string, unknown>).extractions;
		delete (parsed as Record<string, unknown>).sideChats;
	}
	return parsed as ChatRecord;
}

function listChats(): ChatSummary[] {
	try {
		fs.mkdirSync(PATHS.chats, { recursive: true });
		const summaries = fs
			.readdirSync(/* turbopackIgnore: true */ PATHS.chats)
			.filter((f) => f.endsWith(".json"))
			.map((f) => getChat(f.slice(0, -5)))
			.filter((r): r is ChatRecord => r !== null)
			.map(({ messages, tree, turns, imageSnapshots: _imageSnapshots, ...summary }) => {
				// Per-record isolation (Wave B): a record whose messages fail the
				// projection (e.g. pre-Wave-B UIMessage-format scratch — the
				// zero-back-compat wipe makes these "corrupt") must not blank the
				// whole sidebar — same isolation getChat's per-file catch gives.
				try {
					return {
						// Usage stays out of the list payload; the session picker needs
						// summaries only.
						...summary,
						// Normalized kind: absent record field reads as teach.
						kind: summary.kind ?? "teach",
						messageCount: messages.length,
						hasPlan: !!tree?.nodes.length,
						// Record-derived status for the session picker: phase from the
						// transcript's explicit events (probe_done concluded / verdict
						// accepted — docs/archive/probe-teach-split.md §4), pending question
						// from the native dangling-call scan. Wave D: both folds read
						// the NATIVE record (core/phases.ts phaseAt3Lh +
						// native-messages.ts danglingQuestionOf). Liveness (busy) is
						// NOT record-derived — the API route merges it (ChatListItem).
						phase: phaseAt3Lh(messages),
						pendingQuestion: danglingQuestionOf(messages) !== null,
						// Practice: a posed problem with no conclude (the sidebar's
						// "Problem waiting"); false on teaching sessions, which
						// have no problem tool.
						pendingProblem: activeProblemOf(messages) !== null,
					};
				} catch (err) {
					console.error(`[chat ${summary.id}] summary projection failed:`, err);
					return null;
				}
			})
			.filter((s) => s !== null)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		cacheBranchPaths(summaries);
		return summaries;
	} catch {
		return [];
	}
}

/** Persist the full native message list (the record IS the agent state —
 *  Wave B: replay is state.messages = record.messages). SILENT by the
 *  events law — see the SILENCE LAW comment at createChat. */
function saveMessages(id: string, messages: LhMessage[]): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.messages = messages;
	record.updatedAt = new Date().toISOString();
	writeChat(record);
}

/** Truncate a validated terminal turn. The service layer checks that the
 * target is a leaf and that no live work is attached before calling this
 * storage operation. Usage entries and plan markers that belong to removed
 * messages leave with the removed transcript. */
function truncateChatAtMessage(id: string, messageId: string): { removedMessageIds: string[] } {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	const index = record.messages.findIndex(message => message.id === messageId);
	if (index < 0) throw new Error("Leaf message not found");
	const removed = record.messages.slice(index);
	const removedMessageIds = removed.map(message => message.id).filter(Boolean);
	const removedIds = new Set(removedMessageIds);
	record.messages = record.messages.slice(0, index);
	if (record.turns) record.turns = record.turns.filter(turn => !removedIds.has(turn.messageId));
	if (record.tree && removed.some(message => message.role === "custom" && message.customType === "plan-block")) {
		record.tree = undefined;
	}
	record.updatedAt = new Date().toISOString();
	writeChat(record);
	emit("chats-changed", {});
	return { removedMessageIds };
}

/** A synchronous read/merge/write keeps concurrent worker and turn writes from losing snapshots. */
function saveImageSnapshot(id: string, snapshotId: string, image: ImageSnapshot): void {
	if (!/^[a-f0-9]{64}$/.test(snapshotId) || createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex") !== snapshotId) {
		throw new Error("Invalid image snapshot identity");
	}
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	if (record.imageSnapshots?.[snapshotId]) return;
	record.imageSnapshots = { ...record.imageSnapshots, [snapshotId]: {
		mimeType: image.mimeType, data: image.data, width: image.width, height: image.height,
	} };
	writeChat(record);
}

/** Append one usage entry to the record's turn log — idempotent per
 * turn id: each REQUEST carries its own id, so a replay of the same turn's
 * persist appends once, while continuation turns (which share a response
 *  message id) each keep their usage. */
function appendTurnUsage(id: string, entry: TurnUsage): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.turns = record.turns?.some((t) => t.id === entry.id)
		? record.turns
		: [...(record.turns ?? []), entry];
	writeChat(record);
}

/** Persist the per-chat model/thinking settings — replace-whole (the
 * picker sends the complete object; absent = config defaults). */
function saveSettings(id: string, settings: ChatSettings): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	// Like saveTree: a settings tweak is not conversation activity, so it
	// deliberately does NOT bump updatedAt (sidebar order must not churn).
	record.settings = settings;
	writeChat(record);
}

/** Rename a session (the header's click-to-edit title, 2026-09-17). Like
 * saveSettings, a rename is NOT conversation activity: updatedAt stays put
 * so sidebar order never churns. Same fallback as createChat — the empty
 * string becomes "Untitled session" (the API gate rejects it first; this
 * is the honest floor for any other caller). */
function renameChat(id: string, title: string): ChatRecord {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.title = title.trim() || "Untitled session";
	writeChat(record);
	emit("chats-changed", {});
	return record;
}

/** Delete the session record file entirely (session-deletion wave 6,
 *  owner 2026-09-22). False when the id is unknown — the route turns that
 *  into a 404. The record's graph traces and jobs are the route's
 *  choreography (core/graph-deletion.ts), not the store's. */
function deleteChat(id: string): boolean {
	try {
		invalidateBranchPaths();
		fs.unlinkSync(chatFile(id));
		removeLeftoverTemps(chatFile(id));
		emit("chats-changed", {}); // only a real removal — the present-entry law
		return true;
	} catch {
		return false; // never existed, already deleted, or unreadable — same answer
	}
}

/** Persist the session plan tree (plan tools call this in execute). */
function saveTree(id: string, tree: PlanTree): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.tree = tree;
	// Deliberately does NOT bump updatedAt: tree mutations piggyback on the
	// turn's saveMessages, and sidebar ordering shouldn't churn on tree edits.
	writeChat(record);
}

export const chatStore: ChatStore = {
	createChat,
	createBranch,
	getChat,
	listChats,
	saveMessages,
	truncateChatAtMessage,
	saveImageSnapshot,
	saveTree,
	saveSettings,
	renameChat,
	deleteChat,
	appendTurnUsage,
};
