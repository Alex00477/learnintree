import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";
import { writeFileAtomicSync } from "./atomic-write.ts";

export interface ReplyAnnotationValue {
	summary: string;
	doubt: string;
	updatedAt?: number | null;
}

type SessionAnnotations = Record<string, ReplyAnnotationValue>;
interface State {
	version: 1;
	legacyAdaptiveReviewMigrated: boolean;
	sessions: Record<string, SessionAnnotations>;
}

const emptyState = (): State => ({ version: 1, legacyAdaptiveReviewMigrated: false, sessions: {} });
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function normalizedNote(value: unknown): ReplyAnnotationValue | null {
	if (!record(value)) return null;
	const summary = typeof value.summary === "string" ? value.summary : "";
	const doubt = typeof value.doubt === "string" ? value.doubt : "";
	if (summary.length > 20_000 || doubt.length > 20_000 || (!summary && !doubt)) return null;
	const updatedAt = typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt) ? value.updatedAt : null;
	return { summary, doubt, updatedAt };
}

function legacyAnnotations(filename: string): { found: boolean; sessions: Record<string, SessionAnnotations> } {
	let raw: string;
	try {
		const stat = fs.lstatSync(filename);
		if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("旧批注数据不是普通文件，已跳过迁移。");
		raw = fs.readFileSync(filename, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { found: false, sessions: {} };
		throw error;
	}
	const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""));
	if (!record(parsed) || parsed.version !== 1 || !record(parsed.annotations)) {
		throw new Error("旧智能复习数据格式无效，已跳过批注迁移。");
	}
	const sessions: Record<string, SessionAnnotations> = {};
	for (const [sessionId, messages] of Object.entries(parsed.annotations)) {
		if (!/^[A-Za-z0-9_-]{1,160}$/.test(sessionId) || !record(messages)) continue;
		const notes: SessionAnnotations = {};
		for (const [messageId, rawNote] of Object.entries(messages)) {
			if (!messageId || messageId.length > 512) continue;
			const note = normalizedNote(rawNote);
			if (note) notes[messageId] = note;
		}
		if (Object.keys(notes).length) sessions[sessionId] = notes;
	}
	return { found: true, sessions };
}

function mergeLegacy(target: State, source: Record<string, SessionAnnotations>): void {
	for (const [sessionId, notes] of Object.entries(source)) {
		target.sessions[sessionId] ??= {};
		for (const [messageId, note] of Object.entries(notes)) {
			const existing = target.sessions[sessionId]![messageId];
			target.sessions[sessionId]![messageId] = existing
					? { summary: existing.summary || note.summary, doubt: existing.doubt || note.doubt, updatedAt: existing.updatedAt ?? note.updatedAt ?? null }
					: note;
		}
	}
}

export function createReplyAnnotationStore(options: { filePath: string; legacyFilePath: string }) {
	const read = (): State => {
		let state: State;
		try {
			const parsed: unknown = JSON.parse(fs.readFileSync(options.filePath, "utf8").replace(/^\uFEFF/, ""));
			if (!record(parsed) || parsed.version !== 1 || typeof parsed.legacyAdaptiveReviewMigrated !== "boolean" || !record(parsed.sessions)) throw new Error("批注记录格式无效。");
			state = parsed as unknown as State;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			state = emptyState();
		}
		if (!state.legacyAdaptiveReviewMigrated) {
			try {
				const legacy = legacyAnnotations(options.legacyFilePath);
				if (legacy.found) mergeLegacy(state, legacy.sessions);
			} catch (error) {
				console.warn("[reply-annotations] Could not migrate legacy review notes:", error);
			}
			state.legacyAdaptiveReviewMigrated = true;
			write(state);
		}
		return state;
	};
	const write = (state: State): void => {
		fs.mkdirSync(path.dirname(options.filePath), { recursive: true });
		writeFileAtomicSync(options.filePath, JSON.stringify(state, null, "\t"), { allowInPlaceFallback: true });
	};
	return {
		get(sessionId: string): SessionAnnotations {
			return structuredClone(read().sessions[sessionId] ?? {});
		},
		getMany(sessionIds: readonly string[]): Record<string, SessionAnnotations> {
			const sessions = read().sessions;
			return Object.fromEntries(sessionIds.map(id => [id, structuredClone(sessions[id] ?? {})]));
		},
		save(sessionId: string, messageId: string, patch: Partial<Pick<ReplyAnnotationValue, "summary" | "doubt">>): ReplyAnnotationValue {
			const state = read();
			const previous = state.sessions[sessionId]?.[messageId] ?? { summary: "", doubt: "" };
			const next = {
				summary: (patch.summary ?? previous.summary).trim(),
				doubt: (patch.doubt ?? previous.doubt).trim(),
				updatedAt: Date.now(),
			};
			if (next.summary || next.doubt) {
				state.sessions[sessionId] ??= {};
				state.sessions[sessionId]![messageId] = next;
			} else {
				delete state.sessions[sessionId]?.[messageId];
				if (state.sessions[sessionId] && !Object.keys(state.sessions[sessionId]!).length) delete state.sessions[sessionId];
			}
			write(state);
			return next;
		},
	};
}

const replyAnnotationStore = createReplyAnnotationStore({
	filePath: path.join(PATHS.data, "reply-annotations.json"),
	legacyFilePath: path.join(PATHS.data, "core-plugin-data", "adaptive-review", "adaptive-review.json"),
});

export const getReplyAnnotations = (sessionId: string) => replyAnnotationStore.get(sessionId);
export const getReplyAnnotationsForSessions = (sessionIds: readonly string[]) => replyAnnotationStore.getMany(sessionIds);
export const saveReplyAnnotation = (sessionId: string, messageId: string, patch: Partial<Pick<ReplyAnnotationValue, "summary" | "doubt">>) => replyAnnotationStore.save(sessionId, messageId, patch);
