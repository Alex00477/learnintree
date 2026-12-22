import { isJobLive } from "../agent/subagents/aborts.ts";
import { titleFromPrompt, type ChatRecord } from "../core/contracts.ts";
import { stores } from "./stores.ts";
import { isTurnRunning } from "./turn-liveness.ts";
import { clearTurnFailure } from "./turn-runs.ts";
import { discardChatDeliveries } from "./jobs.ts";
import { branchPathForChat, listBranchPathRecords } from "../store/chats.ts";

export const { createChat, createBranch, getChat, listChats } = stores.chatStore;
export { branchPathForChat, listBranchPathRecords };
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

export type LeafDeleteOutcome =
	| { ok: false; status: 400; code: "invalid_leaf"; error: string }
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: false; status: 409; code: "turn_in_flight" | "jobs_running" | "not_leaf"; error: string; jobIds: string[] }
	| { ok: true; kind: "deleted" | "truncated"; chatId: string; removedMessages: number; parentChatId?: string };

function isLearnerTurn(message: { role: string; customType?: string }): boolean {
	return message.role === "user" || (message.role === "custom" && message.customType === "practice-thinking");
}

function directBranchChildren(chatId: string): ChatRecord[] {
	return stores.chatStore.listChats()
		.map(summary => stores.chatStore.getChat(summary.id))
		.filter((child): child is ChatRecord => !!child && child.branch?.parentChatId === chatId);
}

function hasDependentChild(children: readonly ChatRecord[], targetMessageIds: ReadonlySet<string>): boolean {
	return children.some(child => !child.branch?.sourceMessageId || targetMessageIds.has(child.branch.sourceMessageId));
}

/** The learner message id of the deletable final turn, or null when the
 * session ends in no learner turn or that turn still anchors a branch. The
 * chat view uses this to expose the same leaf affordance as the tree. */
export function leafDeleteTargetId(chatId: string): string | null {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return null;
	const parent = record.branch ? stores.chatStore.getChat(record.branch.parentChatId) : null;
	const inheritedIds = new Set(parent?.messages.map(message => message.id) ?? []);
	const targetIndex = record.messages.findLastIndex(message => isLearnerTurn(message) && !inheritedIds.has(message.id));
	const target = targetIndex >= 0 ? record.messages[targetIndex] : undefined;
	if (!target?.id) return null;
	const targetMessageIds = new Set(record.messages.slice(targetIndex).map(message => message.id).filter(Boolean));
	if (hasDependentChild(directBranchChildren(chatId), targetMessageIds)) return null;
	return target.id;
}

/** Remove a terminal visual turn. A branch that contains only its opening
 * turn is removed as a record; all other leaves truncate the current record
 * before the learner message, preserving earlier context and descendants
 * that were rooted in earlier turns. */
export async function deleteLeafChatNode(chatId: string, messageId: string): Promise<LeafDeleteOutcome> {
	const record = stores.chatStore.getChat(chatId);
	if (!record) return { ok: false, status: 404, code: "not_found", error: "No such session" };
	const blocker = runningWorkBlocker(chatId);
	if (blocker) return blocker;

	const targetIndex = record.messages.findIndex(message => message.id === messageId);
	if (targetIndex < 0 || !isLearnerTurn(record.messages[targetIndex]!)) {
		return { ok: false, status: 400, code: "invalid_leaf", error: "只能删除对话树中的末端学习轮次。" };
	}
	const nextLearnerIndex = record.messages.findIndex((message, index) => index > targetIndex && isLearnerTurn(message));
	if (nextLearnerIndex >= 0) {
		return { ok: false, status: 409, code: "not_leaf", error: "这个结点后面还有对话，不能删除。", jobIds: [] };
	}

	const endIndex = record.messages.length - 1;
	const targetMessageIds = new Set(record.messages.slice(targetIndex, endIndex + 1).map(message => message.id));
	const directChildren = directBranchChildren(chatId);
	const dependentChild = hasDependentChild(directChildren, targetMessageIds);
	if (dependentChild) {
		return { ok: false, status: 409, code: "not_leaf", error: "这个结点还有分支，不能删除。", jobIds: [] };
	}

	if (record.branch && directChildren.length === 0) {
		const parent = stores.chatStore.getChat(record.branch.parentChatId);
		const inheritedIds = new Set(parent?.messages.map(message => message.id) ?? []);
		const ownLearnerBefore = record.messages.slice(0, targetIndex).some(message => isLearnerTurn(message) && !inheritedIds.has(message.id));
		if (!ownLearnerBefore) {
			const deleted = await deleteChatSession(chatId);
			if (!deleted.ok) return deleted;
			return { ok: true, kind: "deleted", chatId, parentChatId: record.branch.parentChatId, removedMessages: record.messages.length };
		}
	}

	const result = stores.chatStore.truncateChatAtMessage(chatId, messageId);
	return { ok: true, kind: "truncated", chatId, removedMessages: result.removedMessageIds.length };
}

function finishChatRecordDeletion(chatId: string): number {
	const jobsRemoved = stores.jobStore.deleteJobsForChat(chatId);
	if (!stores.chatStore.deleteChat(chatId)) throw new Error("Could not remove the selected session record.");
	discardChatDeliveries(chatId);
	clearTurnFailure(chatId);
	return jobsRemoved;
}
