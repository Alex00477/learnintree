import type { ChatBranch, ChatBranchColor, ChatBranchKind, PracticeBranchSettings } from "./contracts/chat.ts";

export type { ChatBranch, ChatBranchColor, ChatBranchKind, PracticeBranchSettings };

export function branchColorOf(branch: ChatBranch | undefined, hasPlan: boolean): ChatBranchColor {
	if (branch?.kind === "practice") return "blue";
	return hasPlan ? "green" : "black";
}

export function practiceGroupsOf(settings: PracticeBranchSettings) {
	if (settings.questionGroups?.length) return settings.questionGroups;
	return [{
		count: settings.count ?? 5,
		types: settings.types?.length ? settings.types : ["简答题"],
		difficulty: settings.difficulty ?? "medium",
		...(settings.focus?.trim() ? { focus: settings.focus.trim() } : {}),
	}];
}

export function branchPrompt(branch: ChatBranch): string {
	const lines = [
		"[Learning branch context]",
		"You are answering inside a user-created branch of the learning conversation.",
		"The transcript before this point is the copied context at the branch's opening position.",
		"This branch is independent after its opening: the parent and sibling branches do not see this branch, and you do not see any of their later messages. Do not resume or complete the parent plan. Only a plan created in this branch belongs here.",
		branch.kind === "practice"
			? "This is a practice branch. Generate practice work using the selected learning context and the preferences below. Follow each question group and its requested count, difficulty, types, and focus. Ask the learner to respond before revealing solutions. After each response, assess it, explain the answer and reasoning, then continue until all groups are complete. For a restatement question (复述题), ask the learner to explain in their own words, then evaluate accuracy, gaps, and misconceptions."
			: "This is an explanation branch. Explain the learner's question using the copied learning context, including why the idea matters here. If the learner asks for a learning plan, use the existing plan workflow and tools.",
	];
	if (branch.practice) {
		lines.push("Practice question groups:");
		practiceGroupsOf(branch.practice).forEach((group, index) => {
			lines.push(`- Group ${index + 1}: ${group.count} question(s); difficulty: ${group.difficulty || "model-selected"}; types: ${group.types.join(", ") || "model-selected"}; focus: ${group.focus || "the selected learning context"}.`);
		});
	}
	return lines.join("\n");
}

export function branchTitle(index: number | string, question: string): string {
	const compact = question.replace(/\s+/g, " ").trim();
	const suffix = compact.length > 56 ? `${compact.slice(0, 55).trimEnd()}…` : compact;
	return `分支 ${index} · ${suffix || "继续解释"}`;
}

/** Minimal chat fields needed to derive a branch's hierarchical label. The
 * numbering follows the conversation tree: siblings are ordered by branch
 * creation time and a nested branch appends its own ordinal, e.g. 1.1. */
export interface BranchPathChat {
	id: string;
	createdAt: string;
	branch?: Pick<ChatBranch, "parentChatId" | "createdAt">;
}

export function branchPathMap(chats: readonly BranchPathChat[]): Map<string, string> {
	const byId = new Map(chats.map(chat => [chat.id, chat]));
	const children = new Map<string, BranchPathChat[]>();
	for (const chat of chats) {
		const parentId = chat.branch?.parentChatId;
		if (!parentId) continue;
		const list = children.get(parentId) ?? [];
		list.push(chat);
		children.set(parentId, list);
	}
	for (const list of children.values()) {
		list.sort((a, b) => (a.branch?.createdAt ?? a.createdAt).localeCompare(b.branch?.createdAt ?? b.createdAt) || a.id.localeCompare(b.id));
	}
	const paths = new Map<string, string>();
	const visiting = new Set<string>();
	const visit = (chat: BranchPathChat): string => {
		const cached = paths.get(chat.id);
		if (cached !== undefined) return cached;
		if (!chat.branch || visiting.has(chat.id)) return "";
		visiting.add(chat.id);
		const siblings = children.get(chat.branch.parentChatId) ?? [];
		const index = siblings.findIndex(sibling => sibling.id === chat.id);
		const parent = byId.get(chat.branch.parentChatId);
		const parentPath = parent ? visit(parent) : "";
		visiting.delete(chat.id);
		if (index < 0) return "";
		const path = parentPath ? `${parentPath}.${index + 1}` : String(index + 1);
		paths.set(chat.id, path);
		return path;
	};
	for (const chat of chats) if (chat.branch) visit(chat);
	return paths;
}

/** Show the live hierarchical branch path in labels that store a default
 * branch title. Custom (non-numbered) titles are left untouched. */
export function branchDisplayTitle(title: string, branchPath: string | undefined): string {
	const path = branchPath?.trim();
	if (!path) return title;
	const match = title.match(/^分支\s*[\d.]+\s*·\s*/);
	if (!match) return title;
	return `${branchTitle(path, title.slice(match[0].length))}`;
}

export function branchContextWasAdded(messages: readonly { role: string; customType?: string }[]): boolean {
	return messages.some((message) => message.role === "custom" && message.customType === "branch-context");
}
