/** Local Blueprint-compatible connection sources. Secrets never enter DTOs. */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { parse as parseToml } from "smol-toml";
import { createProvider, type Api, type Model, type Provider, type ModelInputModality, type ThinkingLevelMap } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { openAICodexResponsesApi } from "@earendil-works/pi-ai/api/openai-codex-responses.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { configureAdditionalProviders } from "../agent/models.ts";
import { dshStream, type DshBridge, type DshCatalogModel } from "../agent/harness/deepseek-stream.ts";

const CLAUDE_DESKTOP_PROVIDER = "claude-desktop";
export const HARNESS_PROVIDER_IDS = ["openai-codex", CLAUDE_DESKTOP_PROVIDER, "deepseek-harness"] as const;
const zeroCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function readJson(file: string): Record<string, unknown> {
	try { return record(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))); } catch { return {}; }
}
function httpUrl(value: string): string | undefined {
	try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.toString().replace(/\/$/, "") : undefined; } catch { return undefined; }
}
function positiveNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
function codexThinkingMap(efforts: readonly string[]): ThinkingLevelMap {
	const available = new Set(efforts.map((effort) => effort.toLowerCase()));
	const map: ThinkingLevelMap = { off: null };
	for (const level of ["minimal", "low", "medium", "high", "xhigh"] as const) map[level] = available.has(level) ? level : null;
	map.max = available.has("max") ? "max" : available.has("ultra") ? "ultra" : null;
	return map;
}
interface CodexCatalogEntry {
	id: string;
	name?: string;
	input?: ModelInputModality[];
	reasoning?: boolean;
	thinkingLevelMap?: ThinkingLevelMap;
	contextWindow?: number;
}
/** The cc-switch model catalog Codex itself reads via `model_catalog_json`.
 *  Undefined means no usable catalog; an explicit empty array remains empty
 *  (the active Codex list must not gain built-in models the agent cannot see). */
function readCodexModelCatalog(home: string, config: Record<string, unknown>): CodexCatalogEntry[] | undefined {
	const configured = text(config.model_catalog_json);
	if (!configured) return undefined;
	const file = path.isAbsolute(configured) ? configured : path.join(home, configured);
	let value: Record<string, unknown>;
	try { value = record(JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))); } catch { return undefined; }
	if (!Array.isArray(value.models)) return undefined;
	const entries: CodexCatalogEntry[] = [];
	const seen = new Set<string>();
	for (const row of value.models) {
		const item = record(row);
		const id = text(item.slug) || text(item.id) || text(item.model);
		if (!id || seen.has(id)) continue;
		const visibility = text(item.visibility).toLowerCase();
		if (visibility === "hide" || visibility === "hidden" || item.supported_in_api === false) continue;
		seen.add(id);
		const input = Array.isArray(item.input_modalities)
			? item.input_modalities.filter((modality): modality is ModelInputModality => modality === "text" || modality === "image")
			: undefined;
		const efforts = Array.isArray(item.supported_reasoning_levels)
			? item.supported_reasoning_levels.map((level) => text(record(level).effort) || text(level)).filter(Boolean)
			: undefined;
		const contextWindow = positiveNumber(item.context_window) ?? positiveNumber(item.max_context_window);
		entries.push({
			id,
			name: text(item.display_name) || text(item.displayName) || text(item.name) || text(item.description) || undefined,
			...(input?.length ? { input } : {}),
			...(efforts !== undefined ? { reasoning: efforts.length > 0, ...(efforts.length ? { thinkingLevelMap: codexThinkingMap(efforts) } : {}) } : {}),
			...(contextWindow ? { contextWindow } : {}),
		});
	}
	return entries;
}
interface CodexConnection { ready: boolean; model?: string; baseUrl: string; api: Api; key?: string; headers?: Record<string, string>; message: string; catalog?: CodexCatalogEntry[] }
function codexConnection(): CodexConnection {
	const home = process.env.CODEX_HOME || path.join(homedir(), ".codex");
	let config: Record<string, unknown> = {};
	try { config = record(parseToml(fs.readFileSync(path.join(home, "config.toml"), "utf8").replace(/^\uFEFF/, ""))); }
	catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") return { ready: false, api: "openai-responses", baseUrl: "", message: "Codex config.toml could not be read or parsed." }; }
	const catalog = readCodexModelCatalog(home, config);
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
		return { ready, model, api: provider.wire_api === "chat" ? "openai-completions" : "openai-responses", baseUrl, key: key || "not-needed", headers, catalog, message: ready ? "Using the active provider from Codex config.toml." : "The active Codex provider needs its own API credential." };
	}
	const apiKey = text(auth.OPENAI_API_KEY);
	if (apiKey) return { ready: true, model, baseUrl: "https://api.openai.com/v1", api: "openai-responses", key: apiKey, catalog, message: "Using the API credential saved by Codex." };
	const access = text(record(auth.tokens).access_token);
	let expired = false;
	try { const payload = JSON.parse(Buffer.from(access.split(".")[1] ?? "", "base64url").toString()); expired = typeof payload.exp === "number" && payload.exp * 1000 <= Date.now(); } catch { expired = Boolean(access); }
	return { ready: Boolean(access) && !expired, model, baseUrl: "https://chatgpt.com/backend-api", api: "openai-codex-responses", key: access, catalog,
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
export function codexProvider(): Provider {
	const state = codexConnection();
	const candidates = getBuiltinModels("openai-codex");
	const template = candidates[0];
	const selected: readonly Model<Api>[] = state.catalog
		? state.catalog.flatMap(entry => {
			const builtin = candidates.find(model => model.id === entry.id);
			if (builtin) return [{ ...builtin, id: entry.id, name: entry.name || builtin.name }];
			if (!template) return [];
			return [{
				...template,
				id: entry.id,
				name: entry.name || entry.id,
				...(entry.input ? { input: entry.input } : {}),
				...(entry.reasoning !== undefined ? { reasoning: entry.reasoning, ...(entry.reasoning === false ? { thinkingLevelMap: undefined } : entry.thinkingLevelMap ? { thinkingLevelMap: entry.thinkingLevelMap } : {}) } : {}),
				...(entry.contextWindow ? { contextWindow: entry.contextWindow } : {}),
			} as Model<Api>];
		})
		: state.model && !candidates.some(model => model.id === state.model)
			? [...candidates, { ...template!, id: state.model, name: state.model }] : candidates;
	const api = state.api === "openai-codex-responses" ? openAICodexResponsesApi() : state.api === "openai-completions" ? openAICompletionsApi() : openAIResponsesApi();
	return createProvider({ id: "openai-codex", name: "Codex", models: state.ready ? selected.map(model => ({ ...model, provider: "openai-codex", api: state.api, baseUrl: state.baseUrl, cost: zeroCost })) : [], api,
		auth: { apiKey: { name: "Local Codex connection", resolve: async () => state.ready ? { auth: { apiKey: state.key, baseUrl: state.baseUrl, headers: state.headers }, source: "Codex configuration" } : undefined } } });
}
function claudeDesktopHome(): string {
	const override = process.env.CLAUDE_DESKTOP_HOME;
	if (override) return path.resolve(override);
	if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local"), "Claude-3p");
	if (process.platform === "darwin") return path.join(homedir(), "Library", "Application Support", "Claude-3p");
	return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "Claude-3p");
}
function ccSwitchHome(): string {
	const override = process.env.CC_SWITCH_HOME;
	return override ? path.resolve(override) : path.join(homedir(), ".cc-switch");
}
/** The Claude Desktop config seals this token; cc-switch's local gateway
 *  holds the plaintext capability in its own settings table. Read it without
 *  writing, and never expose it in a status/DTO. */
function claudeDesktopGatewayToken(): string {
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(path.join(ccSwitchHome(), "cc-switch.db"), { readOnly: true });
		const row = db.prepare("select value from settings where key = ?").get("claude_desktop_gateway_token") as { value?: unknown } | undefined;
		return text(row?.value);
	} catch { return ""; } finally {
		try { db?.close(); } catch { /* the read is best-effort */ }
	}
}
interface ClaudeDesktopModelInfo { id: string; label?: string; supports1m: boolean }
interface ClaudeDesktopConnection { ready: boolean; baseUrl: string; token?: string; models: ClaudeDesktopModelInfo[]; message: string }
function claudeDesktopConnection(): ClaudeDesktopConnection {
	const unavailable = (message: string, baseUrl = "", models: ClaudeDesktopModelInfo[] = []): ClaudeDesktopConnection => ({ ready: false, baseUrl, models, message });
	try {
		const library = path.join(claudeDesktopHome(), "configLibrary");
		const meta = readJson(path.join(library, "_meta.json"));
		const appliedId = text(meta.appliedId);
		if (!appliedId || !/^[A-Za-z0-9._-]+$/.test(appliedId)) return unavailable("Claude Desktop config was not found.");
		const config = readJson(path.join(library, `${appliedId}.json`));
		const baseUrl = httpUrl(text(config.inferenceGatewayBaseUrl));
		const models: ClaudeDesktopModelInfo[] = [];
		const seen = new Set<string>();
		if (Array.isArray(config.inferenceModels)) for (const value of config.inferenceModels) {
			const entry = record(value);
			const id = text(entry.name);
			if (!id || seen.has(id)) continue;
			seen.add(id);
			models.push({ id, label: text(entry.labelOverride) || undefined, supports1m: entry.supports1m === true });
		}
		if (text(config.inferenceProvider) !== "gateway") return unavailable("Claude Desktop is not using a local gateway provider.");
		if (!baseUrl) return unavailable("The active Claude Desktop provider has no valid HTTP gateway URL.", "", models);
		if (text(config.inferenceGatewayAuthScheme).toLowerCase() !== "bearer") return unavailable("The Claude Desktop gateway uses an unsupported auth scheme.", baseUrl, models);
		if (!models.length) return unavailable("Claude Desktop has no inference models configured.", baseUrl, []);
		const token = claudeDesktopGatewayToken();
		if (!token) return unavailable("The Claude Desktop gateway token is unavailable. Enable the cc-switch Claude Desktop gateway.", baseUrl, models);
		return { ready: true, baseUrl, token, models, message: "Using the active provider from Claude Desktop config." };
	} catch { return unavailable("Claude Desktop config could not be read."); }
}
function claudeDesktopModels(connection: ClaudeDesktopConnection): Model<Api>[] {
	if (!connection.ready) return [];
	const builtins = getBuiltinModels("anthropic");
	const template = builtins[0];
	return connection.models.map(entry => {
		const builtin = builtins.find(model => model.id === entry.id);
		if (builtin) return {
			...builtin,
			id: entry.id,
			name: entry.label || builtin.name,
			provider: CLAUDE_DESKTOP_PROVIDER,
			api: "anthropic-messages",
			baseUrl: connection.baseUrl,
			cost: zeroCost,
			...(entry.supports1m ? { contextWindow: 1_000_000 } : {}),
		};
		if (!template) return undefined;
		return {
			...template,
			id: entry.id,
			name: entry.label || entry.id,
			provider: CLAUDE_DESKTOP_PROVIDER,
			api: "anthropic-messages",
			baseUrl: connection.baseUrl,
			input: ["text", "image"],
			reasoning: true,
			thinkingLevelMap: { off: null, minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
			cost: zeroCost,
			contextWindow: entry.supports1m ? 1_000_000 : 200_000,
			maxTokens: 128_000,
		} as Model<Api>;
	}).filter((model): model is Model<Api> => model !== undefined);
}
export function claudeDesktopProvider(): Provider {
	const state = claudeDesktopConnection();
	return createProvider({ id: CLAUDE_DESKTOP_PROVIDER, name: "Claude Desktop", models: claudeDesktopModels(state), api: anthropicMessagesApi(),
		auth: { apiKey: { name: "Claude Desktop gateway", resolve: async () => state.ready && state.token ? { auth: { baseUrl: state.baseUrl, headers: { Authorization: `Bearer ${state.token}` } }, source: "Claude Desktop config" } : undefined } } });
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
	const codex = codexConnection(); const claudeDesktop = claudeDesktopConnection(); const dsh = readDshBridge();
	return {
		codex: { available: codex.ready, message: codex.message },
		claudeDesktop: { available: claudeDesktop.ready, message: claudeDesktop.message },
		deepseekHarness: { available: Boolean(dsh?.models.length), message: dsh ? `${dsh.models.length} models shared by the local Harness bridge.` : "Enable the LearnHarness bridge plugin in DeepSeek Harness. See integrations/deepseek-harness/README.md." },
	};
}
export function harnessProviderAvailable(provider: string): boolean {
	return provider === "openai-codex" ? codexConnection().ready : provider === CLAUDE_DESKTOP_PROVIDER ? claudeDesktopConnection().ready : provider === "deepseek-harness" ? Boolean(readDshBridge()?.models.length) : false;
}
export function installHarnessProviderSource(): void {
	configureAdditionalProviders(() => [codexProvider(), claudeDesktopProvider(), dshProvider()]);
}

export async function refreshHarnessConnectionCatalog(): Promise<void> {
	const bridge = readDshBridge(); if (!bridge) return;
	const response = await fetch(`${bridge.url}/refresh`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${bridge.token}` } });
	if (!response.ok) throw new Error(`Harness catalog refresh failed (${response.status}).`);
}
