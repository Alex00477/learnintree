import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	inputAppends,
	dismissedAnswer,
	hasUnresolvedQuestion,
	parseChatInput,
	type LhMessage,
	parseProbeGroupAnswerData,
	parseProbeGroupAnswers,
	parseProbeGroupInput,
	preparePluginSubmission,
	probeGroupAnswerSchema,
	probeGroupInputSchema,
	validateProbeGroupAnswers,
	type ChatInput,
} from "../src/core/index.ts";
import { Value } from "typebox/value";
import { probeGroupTool } from "../src/agent/tools/probe-group.ts";

function posedGroup(id: string, questions: string[]): LhMessage {
	return {
		id: "message-" + id,
		role: "assistant",
		content: [{ type: "toolCall", id, name: "probe_group", arguments: { questions } }],
		api: "openai-completions",
		provider: "test",
		model: "test",
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		stopReason: "stop",
		timestamp: Date.now(),
	} as never;
}

const questions = ["Explain the idea in your own words.", "Apply it to a new example."];
const answers = [
	{ index: 1, understanding: 70 as const, note: "I can explain the intuition." },
	{ index: 2, understanding: 30 as const },
];

describe("probe group contract", () => {
	it("accepts two to five questions and rejects empty, one-question, and oversized groups", () => {
		assert.ok(parseProbeGroupInput({ questions }));
		assert.ok(parseProbeGroupInput({ questions: [...questions, "Third", "Fourth", "Fifth"] }));
		assert.equal(parseProbeGroupInput({ questions: ["Only one"] }), undefined);
		assert.equal(parseProbeGroupInput({ questions: [...questions, "Third", "Fourth", "Fifth", "Sixth"] }), undefined);
		assert.equal(parseProbeGroupInput({ questions: ["   ", "Second"] }), undefined);
		assert.equal(Value.Check(probeGroupInputSchema, { questions: ["Only one"] }), false);
	});

	it("requires one ordered answer per question and an allowed understanding stop", () => {
		assert.equal(validateProbeGroupAnswers(questions, answers), null);
		assert.match(validateProbeGroupAnswers(questions, [answers[1]!, answers[0]!]!)!, /ordered response/);
		assert.match(validateProbeGroupAnswers(questions, [answers[0]!]!)!, /exactly one/);
		assert.ok(parseProbeGroupAnswers(answers));
		assert.equal(parseProbeGroupAnswers([{ index: 1, understanding: 65 }, { index: 2, understanding: 100 }]), undefined);
		assert.equal(Value.Check(probeGroupAnswerSchema, { kind: "probe_group", answers, answeredAt: "now" }), true);
	});

	it("keeps group answers structured through plugin submission interception", () => {
		const target = {
			type: "probe-group-answer" as const,
			sessionId: "session",
			sessionKind: "teaching" as const,
			surfaceTarget: {} as never,
			channels: ["answer"] as const,
			question: { occurrence: { messageId: "message", contentIndex: 0, toolCallId: "group-call", toolName: "probe_group" }, questions },
		};
		const prepared = preparePluginSubmission({ type: "probe-group-answer", answers }, target);
		assert.deepEqual(prepared, { type: "probe-group-answer", answers });
		assert.throws(() => preparePluginSubmission({ type: "probe-group-answer", answers: [answers[0]!] }, target));
	});

	it("appends the structured answer only to the exact pending group call", () => {
		const callId = "probe-call-1";
		const messageId = "message-" + callId;
		const occurrence = { messageId, contentIndex: 0, toolCallId: callId, toolName: "probe_group" };
		const messages = [posedGroup(callId, questions)];
		assert.equal(hasUnresolvedQuestion(messages), true);
	const input = parseChatInput({ type: "probe-group-answer", toolCallId: callId, occurrence, answers }) as Extract<ChatInput, { type: "probe-group-answer" }>;
		const [result] = inputAppends({ messages }, input);
		assert.equal(result?.role, "toolResult");
		if (result?.role !== "toolResult") return;
		assert.equal(hasUnresolvedQuestion([...messages, result]), false);
		assert.equal(result.toolName, "probe_group");
		assert.deepEqual(parseProbeGroupAnswerData(result.details)?.answers, answers);
		assert.match(result.content[0]?.type === "text" ? result.content[0].text : "", /"understanding":70/);
		assert.throws(() => inputAppends({ messages: [posedGroup(callId, questions)] }, {
			...input,
			occurrence: { ...occurrence, messageId: "stale-message" },
		}));
		assert.throws(() => inputAppends({ messages: [posedGroup(callId, questions)] }, {
			type: "answer", toolCallId: callId, occurrence, answer: dismissedAnswer("ask", questions.join(" / ")),
		}));
	});

	it("allows at most two posed groups in one probe history", async () => {
		const firstTool = probeGroupTool({ chatId: "session", chatStore: { getChat: () => ({ messages: [] }) } as never }).probe_group!;
		const posed = await firstTool.execute!("first", { questions });
		assert.equal(posed.terminate, true);
		assert.match(posed.content[0]?.type === "text" ? posed.content[0].text : "", /structured ratings/);
		const chatStore = { getChat: () => ({ messages: [posedGroup("first", questions), posedGroup("second", questions)] }) } as never;
		const tool = probeGroupTool({ chatId: "session", chatStore }).probe_group!;
		const result = await tool.execute!("third", { questions });
		assert.equal(result.isError, true);
		assert.match(JSON.stringify(result.details), /two probe groups/);
	});
});
