import type { AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, questionResult } from "../tool-execute.ts";
import { probeGroupInputSchema } from "../../core/contracts/probe.ts";
import type { ChatStore } from "../../core/ports.ts";
import type { LhMessage } from "../../core/native-messages.ts";
import { parseProbeGroupInput } from "../../core/tool-parts.ts";

export interface ProbeGroupContext {
	chatId: string;
	chatStore: ChatStore;
}

function posedProbeGroups(messages: readonly LhMessage[]): number {
	return messages.reduce((count, message) => count + (message.role === "assistant"
		? message.content.filter(block => block.type === "toolCall" && block.name === "probe_group" && parseProbeGroupInput(block.arguments) !== undefined).length
		: 0), 0);
}

/** One screen of open-ended understanding questions, answered as one event. */
export function probeGroupTool(ctx: ProbeGroupContext): Record<string, AgentTool<any>> {
	return {
		probe_group: {
			name: "probe_group",
			label: "probe_group",
			description:
				"Ask 2–5 open-ended understanding questions together. The learner sees all questions on one screen and submits them once; " +
				"each response has a separate understanding rating and optional note. Do not provide answer choices or combine the questions into one prompt. " +
				"A session may show at most two probe groups.",
			parameters: probeGroupInputSchema,
			executionMode: "sequential",
			execute: async (_toolCallId, rawInput) => {
				const input = parseProbeGroupInput(rawInput);
				if (!input) return invalidInputResult("probe_group", ["Provide two to five non-empty questions."]);
				const record = ctx.chatStore.getChat(ctx.chatId);
				if (!record) return invalidInputResult("probe_group", ["The session is no longer available."]);
				if (posedProbeGroups(record.messages) >= 2) {
					return invalidInputResult("probe_group", ["The session already contains two probe groups. Call probe_done now."]);
				}
				if (input.questions.some(question => !question.trim())) {
					return invalidInputResult("probe_group", ["Every probe question must contain text."]);
				}
				return questionResult("Understanding group posed — the turn ends here; the learner's structured ratings arrive as this call's result.");
			},
		},
	};
}
