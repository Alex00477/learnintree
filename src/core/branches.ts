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

export function branchTitle(index: number, question: string): string {
	const compact = question.replace(/\s+/g, " ").trim();
	const suffix = compact.length > 56 ? `${compact.slice(0, 55).trimEnd()}…` : compact;
	return `分支 ${index} · ${suffix || "继续解释"}`;
}

export function branchContextWasAdded(messages: readonly { role: string; customType?: string }[]): boolean {
	return messages.some((message) => message.role === "custom" && message.customType === "branch-context");
}
