/** Local Blueprint-compatible connection sources. Secrets never enter DTOs. */
import fs from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { parse as parseToml } from "smol-toml";
import { createProvider, type Api, type Model, type Provider } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { openAICodexResponsesApi } from "@earendil-works/pi-ai/api/openai-codex-responses.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { configureAdditionalProviders } from "../agent/models.ts";
import { dshStream, type DshBridge, type DshCatalogModel } from "../agent/harness/deepseek-stream.ts";

export const HARNESS_PROVIDER_IDS = ["openai-codex", "deepseek-harness"] as const;
const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function readJson(file: string): Record<string, unknown> {
	try { return record(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))); } catch { return {}; }
}
function httpUrl(value: string): string | undefined {
	try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.toString().replace(/\/$/, "") : undefined; } catch { return undefined; }
}
interface CodexConnection { ready: boolean; model?: string; baseUrl: string; api: Api; key?: string; headers?: Record<string, string>; message: string }
function codexConnection(): CodexConnection {
	const home = process.env.CODEX_HOME || path.join(homedir(), ".codex");
	let config: Record<string, unknown> = {};
	try { config = record(parseToml(fs.readFileSync(path.join(home, "config.toml"), "utf8").replace(/^\uFEFF/, ""))); }
	catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") return { ready: false, api: "openai-responses", baseUrl: "", message: "Codex config.toml could not be read or parsed." }; }
	const model = text(config.model) || undefined;
	const providerId = text(config.model_provider);
	const provider = record(record(config.model_providers)[providerId]);
	const baseUrl = httpUrl(text(provider.base_url));
	const auth = readJson(path.join(home, "auth.json"));
	if (providerId && providerId !== "openai") {
		if (!baseUrl) return { ready: false, model, api: "openai-responses", baseUrl: "", message: "The active Codex provider has no valid HTTP base_url." };
		const envName = text(provider.env_key);
		const key = (envName ? process.env[envName] : text(provider.experimental_bearer_token)) ||
			(!envName && provider.requires_openai_auth === true ? text(auth.OPENAI_API_KEY) || process.env.OPENAI_API_KEY : undefined);
		const headers: Record<string, string> = {};
		for (const [name, value] of Object.entries(record(provider.http_headers))) if (typeof value === "string") headers[name] = value;
		for (const [name, env] of Object.entries(record(provider.env_http_headers))) if (typeof env === "string" && process.env[env]) headers[name] = process.env[env]!;
		const ready = Boolean(key) || (!envName && provider.requires_openai_auth !== true && !provider.auth);
		return { ready, model, api: provider.wire_api === "chat" ? "openai-completions" : "openai-responses", baseUrl, key: key || "not-needed", headers, message: ready ? "Using the active provider from Codex config.toml." : "The active Codex provider needs its own API credential." };
	}
	const apiKey = text(auth.OPENAI_API_KEY);
	if (apiKey) return { ready: true, model, baseUrl: "https://api.openai.com/v1", api: "openai-responses", key: apiKey, message: "Using the API credential saved by Codex." };
	const access = text(record(auth.tokens).access_token);
	let expired = false;
	try { const payload = JSON.parse(Buffer.from(access.split(".")[1] ?? "", "base64url").toString()); expired = typeof payload.exp === "number" && payload.exp * 1000 <= Date.now(); } catch { expired = Boolean(access); }
	return { ready: Boolean(access) && !expired, model, baseUrl: "https://chatgpt.com/backend-api", api: "openai-codex-responses", key: access,
		message: expired ? "The Codex login has expired. Refresh it in Codex, then refresh this connection." : access ? "Using your local Codex login; credentials remain server-side." : "Sign in with Codex first. CODEX_HOME is honored." };
}
export function readDshBridge(): DshBridge | undefined {
	const value = readJson(process.env.LEARNHARNESS_DSH_BRIDGE_FILE || path.join(homedir(), ".learnharness", "deepseek-harness.json"));
	const url = httpUrl(text(value.url));
	if (!url || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname) || !text(value.token) || !Array.isArray(value.models)) return undefined;
	if (typeof value.pid !== "number") return undefined;
	try { process.kill(value.pid, 0); } catch { return undefined; }
	const models = value.models.filter((model): model is DshCatalogModel => {
		const m = record(model); return Boolean(text(m.provider) && text(m.id) && text(m.name));
	});
	return { url, token: text(value.token), models };
}
function codexProvider(): Provider {
	const state = codexConnection();
	const candidates = getBuiltinModels("openai-codex");
	const selected = state.model && !candidates.some(model => model.id === state.model)
		? [...candidates, { ...candidates[0]!, id: state.model, name: state.model }] : candidates;
	const api = state.api === "openai-codex-responses" ? openAICodexResponsesApi() : state.api === "openai-completions" ? openAICompletionsApi() : openAIResponsesApi();
	return createProvider({ id: "openai-codex", name: "Codex", models: state.ready ? selected.map(model => ({ ...model, provider: "openai-codex", api: state.api, baseUrl: state.baseUrl, cost: zeroCost })) : [], api,
		auth: { apiKey: { name: "Local Codex connection", resolve: async () => state.ready ? { auth: { apiKey: state.key, baseUrl: state.baseUrl, headers: state.headers }, source: "Codex configuration" } : undefined } } });
}
function dshProvider(): Provider {
	const bridge = readDshBridge();
	const models: Model<Api>[] = (bridge?.models ?? []).map(item => {
		const supported = item.efforts?.filter(level => ["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level));
		return { id: Buffer.from(JSON.stringify([item.provider, item.id])).toString("base64url"), name: `${item.name} · ${item.provider}`, provider: "deepseek-harness", api: "openai-completions", baseUrl: bridge!.url,
			input: ["text"], cost: zeroCost, reasoning: Boolean(supported?.length),
			...(supported?.length ? { thinkingLevelMap: Object.fromEntries(["off", "minimal", "low", "medium", "high", "xhigh", "max"].map(level => [level, supported.includes(level) ? level : null])) } : {}),
			contextWindow: item.contextWindow ?? 128_000, maxTokens: item.maxTokens ?? 16_384 } as Model<Api>;
	});
	const stream = dshStream(bridge);
	return createProvider({ id: "deepseek-harness", name: "DeepSeek Harness", models, api: { stream, streamSimple: stream },
		auth: { apiKey: { name: "Local Harness bridge", resolve: async () => bridge ? { auth: {}, source: "DeepSeek Harness bridge" } : undefined } } });
}
export function harnessConnectionStatus() {
	const codex = codexConnection(); const dsh = readDshBridge();
	return { codex: { available: codex.ready, message: codex.message }, deepseekHarness: { available: Boolean(dsh?.models.length), message: dsh ? `${dsh.models.length} models shared by the local Harness bridge.` : "Enable the LearnHarness bridge plugin in DeepSeek Harness. See integrations/deepseek-harness/README.md." } };
}
export function harnessProviderAvailable(provider: string): boolean {
	return provider === "openai-codex" ? codexConnection().ready : provider === "deepseek-harness" ? Boolean(readDshBridge()?.models.length) : false;
}
export function installHarnessProviderSource(): void {
	configureAdditionalProviders(() => [codexProvider(), dshProvider()]);
}

export async function refreshHarnessConnectionCatalog(): Promise<void> {
	const bridge = readDshBridge(); if (!bridge) return;
	const response = await fetch(`${bridge.url}/refresh`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${bridge.token}` } });
	if (!response.ok) throw new Error(`Harness catalog refresh failed (${response.status}).`);
}
