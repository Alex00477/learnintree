import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_MODEL_ROLES } from "../src/core/settings.ts";
import {
	parseAgentSettingsBody, parseAppearanceSettingsBody, parseCompactionSettingsBody,
	parseGeneralSettingsBody, parseModelsSettingsBody, SETTINGS_SECTIONS,
} from "../src/server/settings-body.ts";

describe("settings section request parsers", () => {
	it("general uses strict boolean input and replace-whole values", () => {
		assert.deepEqual(parseGeneralSettingsBody({ autoUpdate: false }), { ok: true, settings: { autoUpdate: false } });
		assert.deepEqual(parseGeneralSettingsBody({}), { ok: true, settings: {} });
		assert.equal(parseGeneralSettingsBody({ autoUpdate: "no" }).ok, false);
	});

	it("agent provider roles and worker limits are validated", () => {
		const valid = parseAgentSettingsBody({
			workerRequestConcurrency: 3,
			models: { researcher: { model: { provider: "deepseek", id: "chat" } }, visualMaker: { thinkingLevel: "high" } },
			tools: { research: false }, search: { engine: "tavily" },
		});
		assert.ok(valid.ok);
		assert.deepEqual(valid.settings.models, {
			researcher: { model: { provider: "deepseek", id: "chat" } }, visualMaker: { thinkingLevel: "high" },
		});
		assert.equal(valid.settings.workerRequestConcurrency, 3);
		assert.deepEqual(valid.settings.tools, { research: false });
		assert.equal(parseAgentSettingsBody({ workerRequestConcurrency: 0 }).ok, false);
		assert.equal(parseAgentSettingsBody({ models: { legacyRole: {} } }).ok, false);
		assert.equal(parseAgentSettingsBody({ search: { engine: "unknown" } }).ok, false);
		assert.deepEqual([...BACKGROUND_MODEL_ROLES], ["researcher", "demoBuilder", "visualMaker"]);
	});

	it("appearance accepts supported fields and rejects invalid color/font values", () => {
		const valid = parseAppearanceSettingsBody({ theme: "default", proseFontSize: 18, background: null, fontFamily: null });
		assert.ok(valid.ok);
		assert.deepEqual(valid.settings, { theme: "default", proseFontSize: 18, background: null, fontFamily: null });
		assert.equal(parseAppearanceSettingsBody({ proseFontSize: 99 }).ok, false);
		assert.equal(parseAppearanceSettingsBody({ background: "blue" }).ok, false);
	});

	it("models parse provider slots and reject incomplete or unknown tiers", () => {
		const valid = parseModelsSettingsBody({ strong: { model: { provider: "openai", id: "gpt-4.1" } } });
		assert.deepEqual(valid, { ok: true, settings: { strong: { model: { provider: "openai", id: "gpt-4.1" } } } });
		assert.equal(parseModelsSettingsBody({ unknown: { model: { provider: "x", id: "y" } } }).ok, false);
		assert.equal(parseModelsSettingsBody({ cheap: {} }).ok, false);
		assert.deepEqual(parseModelsSettingsBody({}), { ok: true, settings: {} });
	});

	it("compaction parses thresholds, and the route exposes only current settings sections", () => {
		assert.ok(parseCompactionSettingsBody({ thresholdTokens: 120_000 }).ok);
		assert.equal(parseCompactionSettingsBody({ thresholdTokens: "large" }).ok, false);
		assert.deepEqual(Object.keys(SETTINGS_SECTIONS), ["general", "chat", "agent", "appearance", "compaction", "models", "dictation", "claudeCode"]);
	});
});