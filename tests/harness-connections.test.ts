import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { claudeDesktopProvider, codexProvider, harnessConnectionStatus, harnessProviderAvailable } from "../src/server/harness-connections.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-harness-connections-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

function tempDir(name: string): string {
	return fs.mkdtempSync(path.join(root, `${name}-`));
}
function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
function withEnv<T>(values: Record<string, string | undefined>, run: () => T): T {
	const saved = new Map<string, string | undefined>();
	for (const [key, value] of Object.entries(values)) {
		saved.set(key, process.env[key]);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try { return run(); } finally {
		for (const [key, value] of saved) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

function codexHome(dir: string, catalog?: unknown, model = "gpt-6.1-sol"): string {
	const home = path.join(dir, "codex");
	fs.mkdirSync(home, { recursive: true });
	fs.writeFileSync(path.join(home, "config.toml"), [
		'model_provider = "custom"',
		`model = "${model}"`,
		...(catalog === undefined ? [] : ['model_catalog_json = "cc-switch-model-catalog.json"']),
		"",
		"[model_providers.custom]",
		'name = "Fixture"',
		'base_url = "http://127.0.0.1:15721/v1"',
		'wire_api = "responses"',
		"requires_openai_auth = true",
		'experimental_bearer_token = "PROXY_MANAGED"',
		"",
	].join("\n"));
	if (catalog !== undefined) writeJson(path.join(home, "cc-switch-model-catalog.json"), catalog);
	return home;
}

function claudeDesktopFixture(dir: string, token?: string): { home: string; dbHome: string } {
	const home = path.join(dir, "claude-desktop");
	const library = path.join(home, "configLibrary");
	writeJson(path.join(library, "_meta.json"), { appliedId: "fixture" });
	writeJson(path.join(library, "fixture.json"), {
		inferenceProvider: "gateway",
		inferenceGatewayBaseUrl: "http://127.0.0.1:15721/claude-desktop",
		inferenceGatewayAuthScheme: "bearer",
		inferenceGatewayApiKey: "__sealed__:v1:not-used-by-the-local-gateway-reader",
		inferenceModels: [
			{ name: "claude-fable-5", labelOverride: "claude-fable-5-2", supports1m: true },
			{ name: "claude-haiku-4-5", labelOverride: "gemini-4-neon-cc-format", supports1m: true },
			{ name: "claude-opus-5", labelOverride: "gemini-4-neon-cc-format", supports1m: true },
			{ name: "claude-sonnet-5", labelOverride: "gemini-4-neon-cc-format", supports1m: true },
		],
	});
	const dbHome = path.join(dir, "cc-switch");
	fs.mkdirSync(dbHome, { recursive: true });
	if (token !== undefined) {
		const db = new DatabaseSync(path.join(dbHome, "cc-switch.db"));
		try {
			db.exec("create table settings (key text primary key, value text not null)");
			db.prepare("insert into settings (key, value) values (?, ?)").run("claude_desktop_gateway_token", token);
		} finally { db.close(); }
	}
	return { home, dbHome };
}

function isolatedEnv(codex: string, claudeDesktop: string, ccSwitch: string): Record<string, string> {
	return {
		CODEX_HOME: codex,
		CLAUDE_DESKTOP_HOME: claudeDesktop,
		CC_SWITCH_HOME: ccSwitch,
		LEARNHARNESS_DSH_BRIDGE_FILE: path.join(root, "no-bridge.json"),
	};
}

describe("local harness connections", { concurrency: false }, () => {
	it("Codex exposes only the cc-switch model catalog Codex itself reads", () => {
		const dir = tempDir("codex-catalog");
		const home = codexHome(dir, {
			models: [
				{ slug: "gpt-6.1-sol", display_name: "gpt-6.1-sol", visibility: "list", supported_in_api: true, input_modalities: ["text", "image"], supported_reasoning_levels: [{ effort: "medium" }, { effort: "high" }], context_window: 128000 },
				{ slug: "gpt-6-astra", display_name: "gpt-6-astra", visibility: "list", supported_in_api: true, input_modalities: ["text"], supported_reasoning_levels: [], context_window: 128000 },
				{ slug: "hidden-model", display_name: "Hidden", visibility: "hide", supported_in_api: true },
				{ slug: "not-api", display_name: "Not API", visibility: "list", supported_in_api: false },
			],
		});
		withEnv(isolatedEnv(home, path.join(dir, "claude-desktop"), path.join(dir, "cc-switch")), () => {
			const provider = codexProvider();
			const models = provider.getModels();
			assert.deepEqual(models.map((model) => [model.id, model.name]), [
				["gpt-6.1-sol", "gpt-6.1-sol"],
				["gpt-6-astra", "gpt-6-astra"],
			]);
			for (const model of models) {
				assert.equal(model.provider, "openai-codex");
				assert.equal(model.api, "openai-responses");
				assert.equal(model.baseUrl, "http://127.0.0.1:15721/v1");
			}
		});
	});

	it("Codex falls back to the built-in catalog when no model_catalog_json is configured", () => {
		const dir = tempDir("codex-fallback");
		const home = codexHome(dir);
		withEnv(isolatedEnv(home, path.join(dir, "claude-desktop"), path.join(dir, "cc-switch")), () => {
			const expected = getBuiltinModels("openai-codex").map((model) => model.id);
			assert.deepEqual(codexProvider().getModels().map((model) => model.id), expected);
		});
	});

	it("Codex catalog entries outside pi's built-in list keep their catalog metadata", () => {
		const dir = tempDir("codex-custom-model");
		const home = codexHome(dir, {
			models: [{
				slug: "custom-codex",
				display_name: "Custom Codex",
				visibility: "list",
				supported_in_api: true,
				input_modalities: ["text"],
				supported_reasoning_levels: [{ effort: "high" }],
				context_window: 64000,
			}],
		}, "custom-codex");
		withEnv(isolatedEnv(home, path.join(dir, "claude-desktop"), path.join(dir, "cc-switch")), () => {
			const [model] = codexProvider().getModels();
			assert.ok(model);
			assert.equal(model.id, "custom-codex");
			assert.equal(model.name, "Custom Codex");
			assert.deepEqual(model.input, ["text"]);
			assert.equal(model.reasoning, true);
			assert.equal(model.contextWindow, 64000);
			assert.equal(model.thinkingLevelMap?.high, "high");
			assert.equal(model.thinkingLevelMap?.xhigh, null);
			assert.equal(model.thinkingLevelMap?.off, null);
		});
	});

	it("Claude Desktop exposes every inferenceModels entry and keeps duplicate labels", () => {
		const dir = tempDir("claude-desktop");
		const { home, dbHome } = claudeDesktopFixture(dir, "test-gateway-token");
		withEnv(isolatedEnv(path.join(dir, "codex"), home, dbHome), () => {
			const provider = claudeDesktopProvider();
			const models = provider.getModels();
			assert.equal(provider.id, "claude-desktop");
			assert.deepEqual(models.map((model) => [model.id, model.name]), [
				["claude-fable-5", "claude-fable-5-2"],
				["claude-haiku-4-5", "gemini-4-neon-cc-format"],
				["claude-opus-5", "gemini-4-neon-cc-format"],
				["claude-sonnet-5", "gemini-4-neon-cc-format"],
			]);
			for (const model of models) {
				assert.equal(model.provider, "claude-desktop");
				assert.equal(model.api, "anthropic-messages");
				assert.equal(model.baseUrl, "http://127.0.0.1:15721/claude-desktop");
				assert.equal(model.contextWindow, 1_000_000);
			}
			assert.equal(harnessProviderAvailable("claude-desktop"), true);
			const status = harnessConnectionStatus();
			assert.equal(status.claudeDesktop.available, true);
			assert.equal(status.claudeDesktop.message, "Using the active provider from Claude Desktop config.");
		});
	});

	it("Claude Desktop is unavailable when the cc-switch gateway token is missing", () => {
		const dir = tempDir("claude-desktop-no-token");
		const { home, dbHome } = claudeDesktopFixture(dir);
		withEnv(isolatedEnv(path.join(dir, "codex"), home, dbHome), () => {
			assert.equal(claudeDesktopProvider().getModels().length, 0);
			assert.equal(harnessProviderAvailable("claude-desktop"), false);
			const status = harnessConnectionStatus();
			assert.equal(status.claudeDesktop.available, false);
			assert.match(status.claudeDesktop.message, /gateway token is unavailable/);
		});
	});
});
