import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_MODEL_ROLES, CURRENT_SETTINGS_VERSION, FACTORY_SETTINGS, isHexColor, sanitizeUserSettings } from "../src/core/settings.ts";

describe("settings defaults and validation", () => {
	it("keeps application defaults explicit without model pins", () => {
		assert.equal(CURRENT_SETTINGS_VERSION, 1);
		assert.deepEqual(FACTORY_SETTINGS.general, { autoUpdate: true });
		assert.deepEqual(FACTORY_SETTINGS.agent, { workerRequestConcurrency: 8 });
		assert.equal(FACTORY_SETTINGS.appearance.theme, "default");
		assert.equal(FACTORY_SETTINGS.appearance.proseFontSize, 16);
		assert.equal("models" in FACTORY_SETTINGS, false);
		assert.deepEqual([...BACKGROUND_MODEL_ROLES], ["researcher", "demoBuilder", "visualMaker"]);
	});

	it("accepts hex colors and rejects malformed values", () => {
		for (const value of ["#fff", "#FFFFFF", "#141414"]) assert.equal(isHexColor(value), true);
		for (const value of ["fff", "#ffff", "#gggggg", "white", ""]) assert.equal(isHexColor(value), false);
	});

	it("rejects non-records and preserves only supported settings", () => {
		for (const value of [null, "junk", [1, 2]]) assert.equal(sanitizeUserSettings(value), null);
		const parsed = sanitizeUserSettings({
			version: 1,
			general: { autoUpdate: false },
			agent: { workerRequestConcurrency: 5, models: { researcher: { model: { provider: "deepseek", id: "chat" } } } },
			models: { strong: { model: { provider: "openai", id: "gpt-4.1" } } },
			appearance: { theme: "default", proseFontSize: 18, mdRendering: { headingWeight: 600 } },
			compaction: { thresholdTokens: 120_000 },
			graph: { enabled: true },
		});
		assert.ok(parsed);
		assert.deepEqual(parsed.general, { autoUpdate: false });
		assert.equal(parsed.agent?.workerRequestConcurrency, 5);
		assert.deepEqual(parsed.agent?.models?.researcher?.model, { provider: "deepseek", id: "chat" });
		assert.deepEqual(parsed.models?.strong?.model, { provider: "openai", id: "gpt-4.1" });
		assert.equal(parsed.appearance?.proseFontSize, 18);
		assert.equal(parsed.compaction?.thresholdTokens, 120_000);
		assert.equal(Object.hasOwn(parsed, "graph"), false);
	});

	it("drops invalid values safely and clamps appearance values", () => {
		const parsed = sanitizeUserSettings({
			general: { autoUpdate: "no" },
			agent: { workerRequestConcurrency: 0, models: { teacher: { thinkingLevel: "high" }, researcher: { model: { provider: 2, id: "x" } } } },
			appearance: { theme: "bad slug", proseFontSize: 99, mdRendering: { headingWeight: 5, boldColor: "red" } },
		});
		assert.ok(parsed);
		assert.deepEqual(parsed.general, {});
		assert.equal(parsed.agent?.models, undefined);
		assert.equal(parsed.agent?.workerRequestConcurrency, undefined);
		assert.equal(parsed.appearance?.theme, undefined);
		assert.equal(parsed.appearance?.proseFontSize, 24);
		assert.equal(parsed.appearance?.mdRendering?.headingWeight, 100);
		assert.equal(parsed.appearance?.mdRendering?.boldColor, null);
	});

	it("retains forward-compatible unrelated keys while omitting retired fields", () => {
		const parsed = sanitizeUserSettings({ futureSection: { enabled: true }, chat: { model: "old" }, graph: { enabled: true } });
		assert.ok(parsed);
		assert.deepEqual((parsed as Record<string, unknown>).futureSection, { enabled: true });
		assert.equal(Object.hasOwn(parsed, "chat"), false);
		assert.equal(Object.hasOwn(parsed, "graph"), false);
	});
});
