/** A loopback-only LLM bridge; it never creates DSH agents or executes tools. */
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { createUserMessage, createAssistantMessage, createToolResultMessage } from "@deepseek-ai/dsh-llm";
export const name = "learnharness-dsh-bridge";
export const inject = ["llm"];
export function apply(ctx) {
  const llm = ctx.get("llm");
  const token = randomBytes(32).toString("hex");
  const file = process.env.LEARNHARNESS_DSH_BRIDGE_FILE || join(homedir(), ".learnharness", "deepseek-harness.json");
  let url; let disposed = false; let publishing = Promise.resolve();
  const active = new Set();
  async function publish() {
    const models = [];
    for (const provider of llm.listProviders()) {
      for (const model of await llm.listModels(provider.provider ?? provider.id)) {
        let info;
        try { info = await llm.resolveModelInfo(model.provider, model.id); } catch { /* the catalog may lack live capacity metadata */ }
        models.push({ provider: model.provider, id: model.id, name: model.name,
          ...(info?.context?.contextWindow ? { contextWindow: info.context.contextWindow } : {}),
          ...(info?.defaultMaxTokens ? { maxTokens: info.defaultMaxTokens } : {}),
          ...(info?.reasoning?.efforts?.length ? { efforts: info.reasoning.efforts.map(effort => effort.id) } : {}) });
      }
    }
    if (disposed || !url) return;
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: 1, pid: process.pid, url, token, models }), { mode: 0o600 });
    await rename(temporary, file);
  }
  const refresh = () => { publishing = publishing.catch(() => undefined).then(publish); return publishing; };
  const server = createServer(async (request, response) => {
    const supplied = Buffer.from(request.headers.authorization || ""); const expected = Buffer.from(`Bearer ${token}`);
    if (request.headers.origin || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { response.writeHead(403).end(); return; }
    if (request.method === "POST" && request.url === "/refresh") {
      try { await refresh(); response.writeHead(204).end(); } catch { response.writeHead(503).end(); } return;
    }
    if (request.method !== "POST" || request.url !== "/generate") { response.writeHead(404).end(); return; }
    const abort = new AbortController(); active.add(abort);
    response.on("close", () => abort.abort());
    try {
      const chunks = []; let length = 0;
      for await (const chunk of request) { length += chunk.length; if (length > 32 * 1024 * 1024) { response.writeHead(413).end(); return; } chunks.push(chunk); }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (typeof input.provider !== "string" || typeof input.model !== "string" || !Array.isArray(input.messages) || typeof input.system !== "string") { response.writeHead(400).end(); return; }
      const messages = input.messages.map(message => {
        if (!Array.isArray(message.content) || message.content.some(block => !["text", "reasoning", "tool-call"].includes(block.type))) throw new Error("Unsupported message content.");
        if (message.role === "assistant") return createAssistantMessage({ content: message.content, source: { provider: input.provider, model: input.model } });
        if (message.role === "toolResult") return createToolResultMessage({ callId: message.toolCallId, content: message.content, isError: message.isError === true });
        if (message.role !== "user") throw new Error("Unsupported message role.");
        return createUserMessage({ content: message.content, source: { kind: "user" } });
      });
      const call = await llm.prepareCall({ provider: input.provider, model: input.model,
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        ...(Number.isInteger(input.maxTokens) && input.maxTokens > 0 ? { maxTokens: input.maxTokens } : {}) }, abort.signal);
      response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
      for await (const chunk of call.stream({ ...call.config, system: input.system, messages, tools: input.tools, signal: abort.signal })) {
        if (abort.signal.aborted) break;
        if (!response.write(JSON.stringify(chunk) + "\n")) await new Promise((resolve, reject) => {
          const cleanup = () => { response.off("drain", drained); response.off("close", closed); };
          const drained = () => { cleanup(); resolve(); }; const closed = () => { cleanup(); reject(new Error("Client disconnected")); };
          response.once("drain", drained); response.once("close", closed);
        });
      }
    } catch (error) {
      if (!response.headersSent) response.writeHead(502, { "Content-Type": "application/x-ndjson" });
      if (!response.destroyed) response.write(JSON.stringify({ type: "error", message: error instanceof Error ? error.message : "Harness request failed." }) + "\n");
    } finally { active.delete(abort); response.end(); }
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address(); url = `http://127.0.0.1:${address.port}`;
    void refresh().catch(error => ctx.logger(name).warn("Could not publish LearnHarness model catalog: %s", error.message));
  });
  ctx.on("llm/adapters-updated", () => { void refresh().catch(() => undefined); });
  ctx.on("dispose", async () => {
    disposed = true; for (const abort of active) abort.abort(); server.close(); server.closeAllConnections();
    await publishing.catch(() => undefined);
    try { if (JSON.parse(await readFile(file, "utf8")).token === token) await unlink(file); } catch { /* another bridge owns it, or already removed */ }
  });
}
