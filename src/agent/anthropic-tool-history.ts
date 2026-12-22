const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

function flattenToolHistory(payload: unknown): unknown {
	if (!isPlainRecord(payload) || !Array.isArray(payload.messages)) return payload;
	const toolNames = new Map<string, string>();
	for (const message of payload.messages) {
		if (!isPlainRecord(message) || message.role !== "assistant" || !Array.isArray(message.content)) continue;
		for (const block of message.content) {
			if (isPlainRecord(block) && block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") {
				toolNames.set(block.id, block.name);
			}
		}
	}

	let changed = false;
	const messages = payload.messages.map((message) => {
		if (!isPlainRecord(message) || !Array.isArray(message.content)) return message;
		let messageChanged = false;
		const content = message.content.flatMap((block) => {
			if (!isPlainRecord(block)) return [block];
			if (block.type === "tool_use") {
				messageChanged = true;
				const id = typeof block.id === "string" ? block.id : "unknown";
				const name = typeof block.name === "string" ? block.name : "tool";
				const input = JSON.stringify(block.input ?? {}) ?? "{}";
				return [{ type: "text", text: "Tool call " + name + " [" + id + "] with arguments\n" + input }];
			}
			if (block.type === "tool_result") {
				messageChanged = true;
				const id = typeof block.tool_use_id === "string" ? block.tool_use_id : "unknown";
				const name = toolNames.get(id) ?? "tool";
				const outcome = block.is_error === true ? "failed" : "returned";
				const resultContent = typeof block.content === "string"
					? [{ type: "text", text: block.content }]
					: Array.isArray(block.content) ? block.content : [];
				return [{ type: "text", text: "Tool result from " + name + " (" + outcome + ", " + id + ")" }, ...resultContent];
			}
			return [block];
		});
		if (!messageChanged) return message;
		changed = true;
		return { ...message, content };
	});
	return changed ? { ...payload, messages } : payload;
}

/** Retry a Gemini signature rejection with completed tool exchanges represented
 *  as readable messages. Tool definitions and the saved chat stay intact. */
export function withGeminiThoughtSignatureFallback(fetcher: typeof fetch): typeof fetch {
	return async (input, init) => {
		const retrySeed = input instanceof Request ? input.clone() : new Request(input, init);
		const response = await fetcher(input, init);
		if (response.status !== 400) return response;

		let errorText: string;
		try {
			errorText = await response.clone().text();
		} catch {
			return response;
		}
		if (!/missing a thought_signature/i.test(errorText)) return response;

		let payload: unknown;
		try {
			payload = await retrySeed.clone().json();
		} catch {
			return response;
		}
		const flattened = flattenToolHistory(payload);
		if (flattened === payload) return response;
		return fetcher(retrySeed.url, {
			...init,
			method: retrySeed.method,
			headers: retrySeed.headers,
			body: JSON.stringify(flattened),
			signal: retrySeed.signal,
			credentials: retrySeed.credentials,
			cache: retrySeed.cache,
			redirect: retrySeed.redirect,
			referrer: retrySeed.referrer,
			referrerPolicy: retrySeed.referrerPolicy,
			integrity: retrySeed.integrity,
			keepalive: retrySeed.keepalive,
			mode: retrySeed.mode,
		});
	};
}
