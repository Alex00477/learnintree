import { isJobLive } from "../agent/subagents/aborts.ts";
import { titleFromPrompt } from "../core/contracts.ts";
import { stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";
import { clearTurnFailure } from "./turn-runs.ts";
import { discardChatDeliveries } from "./jobs.ts";

export const { createChat, createBranch, getChat, listChats } = stores.chatStore;
export { titleFromPrompt };

export type ChatDeleteOutcome =
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: false; status: 409; code: "turn_in_flight" | "jobs_running"; error: string; jobIds: string[] }
	| { ok: true; jobsRemoved: number };

export function runningWorkBlocker(chatId: string): Extract<ChatDeleteOutcome, { status: 409 }> | null {
	if (isTurnRunning(chatId)) {
		return {
			ok: false,
			status: 409,
			code: "turn_in_flight",
			error: "A turn is running in this session — try again when it finishes",
			jobIds: [],
		};
	}
	// Legacy records kept completed workers running until delivery. A saved
	// result without a live loop is pending session data, not computing work;
	// deletion must not depend on a prior recovery poll to recognize it.
	const runningJobs = stores.jobStore.listJobs(chatId).filter((job) =>
		job.status === "running" && (!job.result || isJobLive(job.id)));
	if (runningJobs.length > 0) {
		return {
			ok: false,
			status: 409,
			code: "jobs_running",
			error: "Background jobs are still running in this session — try again when they finish",
			jobIds: runningJobs.map((job) => job.id),
		};
	}
	return null;
}

/** Branch snapshots are independent records. Removing a parent does not
 * remove its descendants or mutate their frozen context. */
export async function deleteChatSession(chatId: string): Promise<ChatDeleteOutcome> {
	if (!stores.chatStore.getChat(chatId)) return { ok: false, status: 404, code: "not_found", error: "No such session" };
	const blocker = runningWorkBlocker(chatId);
	if (blocker) return blocker;
	return { ok: true, jobsRemoved: finishChatRecordDeletion(chatId) };
}

export async function settleChatsForDeletion(chatIds: readonly string[]): Promise<{
	chatId: string; failure: Extract<ChatDeleteOutcome, { status: 409 }>;
} | null> {
	for (const chatId of chatIds) {
		const failure = runningWorkBlocker(chatId);
		if (failure) return { chatId, failure };
	}
	return null;
}

export function deleteIdleChatRecord(chatId: string): ChatDeleteOutcome {
	if (!stores.chatStore.getChat(chatId)) return { ok: false, status: 404, code: "not_found", error: "No such session" };
	const blocker = runningWorkBlocker(chatId);
	if (blocker) return blocker;
	return { ok: true, jobsRemoved: finishChatRecordDeletion(chatId) };
}

function finishChatRecordDeletion(chatId: string): number {
	const jobsRemoved = stores.jobStore.deleteJobsForChat(chatId);
	if (!stores.chatStore.deleteChat(chatId)) throw new Error("Could not remove the selected session record.");
	discardChatDeliveries(chatId);
	clearTurnFailure(chatId);
	return jobsRemoved;
}
