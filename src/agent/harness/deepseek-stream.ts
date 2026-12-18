import { createAssistantMessageEventStream, type Api, type AssistantMessage, type StreamFunction, type SimpleStreamOptions, type TextContent, type ThinkingContent, type ToolCall } from "@earendil-works/pi-ai";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import { parseStreamingJson } from "@earendil-works/pi-ai/utils/json-parse";

export interface DshCatalogModel { provider: string; id: string; name: string; contextWindow?: number; maxTokens?: number; efforts?: string[] }
export interface DshBridge { url: string; token: string; models: DshCatalogModel[] }
type Block = TextContent | ThinkingContent | ToolCall;
/** Harness owns model dispatch/auth; LearnHarness keeps its own agent/tool loop. */
export function dshStream(bridge: DshBridge | undefined): StreamFunction {
	return (model, context, options) => {
		const stream = createAssistantMessageEventStream();
		const output: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [],
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "pending", timestamp: Date.now() };
		void (async () => {
			let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
			try {
				if (!bridge) throw new Error("The DeepSeek Harness bridge is not connected.");
				const [provider, id] = JSON.parse(Buffer.from(model.id, "base64url").toString()) as [string, string];
				const messages = context.messages.filter(message => message.role !== "system" && !(message.role === "assistant" && ["aborted", "error"].includes(message.stopReason))).map(message => {
					const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content.map(block => {
						if (block.type === "image") throw new Error("The Harness bridge currently supports text conversations. Use an image-capable API connection for this input.");
						if (block.type === "thinking") return message.role === "assistant" && message.provider === "deepseek-harness" ? { type: "reasoning", text: block.thinking } : null;
						if (block.type === "toolCall") return { type: "tool-call", id: block.id, name: block.name, arguments: JSON.stringify(block.arguments) };
						return { type: "text", text: block.text };
					}).filter(Boolean);
					return { role: message.role, content, ...(message.role === "toolResult" ? { toolCallId: message.toolCallId, isError: message.isError } : {}) };
				});
				const response = await fetch(`${bridge.url}/generate`, { method: "POST", redirect: "error", signal: options?.signal,
					headers: { "Content-Type": "application/json", Authorization: `Bearer ${bridge.token}` },
					body: JSON.stringify({ provider, model: id, system: getCurrentSystemPrompt(context.messages), messages, tools: getCurrentTools(context.messages), reasoningEffort: (options as SimpleStreamOptions | undefined)?.reasoning, maxTokens: options?.maxTokens }) });
				if (!response.ok || !response.body) throw new Error(`Harness bridge refused the call (HTTP ${response.status}).`);
				stream.push({ type: "start", partial: output });
				reader = response.body.getReader();
				const decoder = new TextDecoder(); let buffer = ""; let finished = false;
				const indices = new Map<number, number>(); const argumentText = new Map<number, string>();
				const event = (chunk: Record<string, any>) => {
					if (chunk.type === "error") throw new Error(typeof chunk.message === "string" ? chunk.message : "The Harness request failed.");
					if (chunk.type === "block-start") {
						const index = output.content.length; indices.set(chunk.index, index);
						if (chunk.blockType === "text") { output.content.push({ type: "text", text: "" }); stream.push({ type: "text_start", contentIndex: index, partial: output }); }
						else if (chunk.blockType === "reasoning") { output.content.push({ type: "thinking", thinking: "" }); stream.push({ type: "thinking_start", contentIndex: index, partial: output }); }
						else if (chunk.blockType === "tool-call") { output.content.push({ type: "toolCall", id: `dsh_${chunk.index}`, name: "", arguments: {} }); stream.push({ type: "toolcall_start", contentIndex: index, partial: output }); }
						else { indices.delete(chunk.index); throw new Error(`Unsupported Harness response block: ${chunk.blockType}`); }
						return;
					}
					const index = indices.get(chunk.index); const block = index === undefined ? undefined : output.content[index] as Block | undefined;
					if (chunk.type === "text-delta" && block?.type === "text") { block.text += chunk.text; stream.push({ type: "text_delta", contentIndex: index!, delta: chunk.text, partial: output }); }
					if (chunk.type === "reasoning-delta" && block?.type === "thinking") { block.thinking += chunk.text; stream.push({ type: "thinking_delta", contentIndex: index!, delta: chunk.text, partial: output }); }
					if (chunk.type === "tool-call-delta" && block?.type === "toolCall") {
						block.id = chunk.id; if (chunk.name) block.name = chunk.name;
						const text = (argumentText.get(chunk.index) ?? "") + (chunk.argumentsDelta ?? ""); argumentText.set(chunk.index, text); block.arguments = parseStreamingJson(text);
						stream.push({ type: "toolcall_delta", contentIndex: index!, delta: chunk.argumentsDelta ?? "", partial: output });
					}
					if (chunk.type === "block-end" && block) {
						if (block.type === "text") { block.text = chunk.block.text; stream.push({ type: "text_end", contentIndex: index!, content: block.text, partial: output }); }
						if (block.type === "thinking") { block.thinking = chunk.block.text; stream.push({ type: "thinking_end", contentIndex: index!, content: block.thinking, partial: output }); }
						if (block.type === "toolCall") { block.id = chunk.block.id; block.name = chunk.block.name; block.arguments = typeof chunk.block.arguments === "string" ? JSON.parse(chunk.block.arguments) : chunk.block.arguments; stream.push({ type: "toolcall_end", contentIndex: index!, toolCall: block, partial: output }); }
					}
					if (chunk.type === "usage") { const u = chunk.usage; Object.assign(output.usage, { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cacheRead: u.cacheReadTokens ?? 0, cacheWrite: u.cacheWriteTokens ?? 0, totalTokens: u.totalTokens ?? (u.inputTokens ?? 0) + (u.outputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0) }); }
					if (chunk.type === "finish") { const reason = typeof chunk.reason === "string" ? chunk.reason : chunk.reason?.kind;
						if (reason === "error" || reason === "aborted") throw new Error(chunk.reason?.failure?.message ?? `Harness request ${reason}.`);
						finished = true; output.stopReason = output.content.some(block => block.type === "toolCall") ? "toolUse" : reason === "max-tokens" || reason === "length" ? "length" : "stop"; }
				};
				for (;;) {
					const { done, value } = await reader.read(); buffer += decoder.decode(value, { stream: !done });
					let cut: number;
					while ((cut = buffer.indexOf("\n")) >= 0) { const line = buffer.slice(0, cut); buffer = buffer.slice(cut + 1); if (line.trim()) event(JSON.parse(line)); }
					if (buffer.length > 16 * 1024 * 1024) throw new Error("The Harness bridge returned an oversized event.");
					if (done) break;
				}
				if (buffer.trim()) event(JSON.parse(buffer));
				if (!finished) throw new Error("The Harness stream ended without a finish event.");
				stream.push({ type: "done", reason: output.stopReason as "stop" | "length" | "toolUse", message: output });
			} catch (cause) {
				output.stopReason = options?.signal?.aborted ? "aborted" : "error"; output.errorMessage = cause instanceof Error ? cause.message : String(cause);
				stream.push({ type: "error", reason: output.stopReason, error: output });
			} finally { await reader?.cancel().catch(() => undefined); stream.end(); }
		})();
		return stream;
	};
}
