import assert from "node:assert/strict";
import { it } from "node:test";
import { withGeminiThoughtSignatureFallback } from "../src/agent/anthropic-tool-history.ts";

interface AnthropicRequestBody {
	tools?: unknown[];
	messages: Array<{
		role: string;
		content: Array<Record<string, unknown>>;
	}>;
}

function makeRequest(body: AnthropicRequestBody): { input: string; init: RequestInit } {
	return {
		input: "https://relay.example/v1/messages",
		init: {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
		},
	};
}

const requestBody: AnthropicRequestBody = {
	tools: [{ name: "send_to_user" }],
	messages: [
		{ role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "send_to_user", input: { message: "Answer: 4" } }] },
		{ role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: [{ type: "text", text: "Message received for display." }] }] },
	],
};

it("retries a missing thought signature with readable tool history and keeps tools available", async () => {
	const requests: AnthropicRequestBody[] = [];
	const fetcher: typeof fetch = async (input, init) => {
		const request = input instanceof Request ? input : new Request(input, init);
		const body = await request.clone().json() as AnthropicRequestBody;
		requests.push(body);
		return requests.length === 1
			? new Response("Function call is missing a thought_signature", { status: 400 })
			: new Response("ok", { status: 200 });
	};

	const original = structuredClone(requestBody);
	const request = makeRequest(requestBody);
	const response = await withGeminiThoughtSignatureFallback(fetcher)(request.input, request.init);

	assert.equal(response.status, 200);
	assert.equal(requests.length, 2);
	assert.deepEqual(requests[0], original);
	assert.deepEqual(requests[1]!.tools, original.tools);
	assert.equal(requests[1]!.messages.flatMap((message) => message.content).some((block) => block.type === "tool_use" || block.type === "tool_result"), false);
	assert.match(String(requests[1]!.messages[0]!.content[0]!.text), /send_to_user/);
	assert.match(String(requests[1]!.messages[1]!.content[0]!.text), /send_to_user.*returned/);
	assert.deepEqual(requestBody, original);
});

it("leaves other errors and successful requests alone", async () => {
	for (const response of [new Response("ok", { status: 200 }), new Response("another bad request", { status: 400 })]) {
		let calls = 0;
		const fetcher: typeof fetch = async () => { calls += 1; return response.clone(); };
		const request = makeRequest(requestBody);
		const result = await withGeminiThoughtSignatureFallback(fetcher)(request.input, request.init);
		assert.equal(result.status, response.status);
		assert.equal(calls, 1);
	}
});
