import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_MODEL_ROLES, FACTORY_SETTINGS, sanitizeUserSettings, type UserSettings } from "../src/core/settings.ts";
import { resolveConversationSpec, resolveModelSpec, resolveRoleSpec, resolveSettings, resolveSlot } from "../src/core/settings-resolution.ts";

describe("current settings resolution", () => {
	it("first boot resolves user-facing defaults without pinning models", () => {
		const settings = resolveSettings(null);
		assert.equal(settings.general.autoUpdate, true);
		assert.equal(settings.agent.workerRequestConcurrency, 8);
		assert.deepEqual(settings.agent.tools, {});
		assert.deepEqual(settings.agent.prompts, {});
		assert.equal(settings.models.strong, null);
		assert.equal(settings.agent.models.researcher, undefined);
		assert.equal(settings.appearance.theme, "default");
		assert.equal(settings.compaction.thresholdTokens, FACTORY_SETTINGS.compaction.thresholdTokens);
		assert.deepEqual([...BACKGROUND_MODEL_ROLES], ["researcher", "demoBuilder", "visualMaker"]);
	});

	it("provider model overrides resolve from their slot while preserving explicit thinking", () => {
		const input: UserSettings = {
			version: 1,
			models: { cheap: { model: { provider: "deepseek", id: "deepseek-chat" }, thinkingLevel: "high" } },
			agent: { models: { researcher: { thinkingLevel: "medium" } } },
		};
		const settings = resolveSettings(input);
		assert.deepEqual(settings.agent.models.researcher, { provider: "deepseek", id: "deepseek-chat", thinkingLevel: "medium" });
		assert.deepEqual(settings.agent.models.demoBuilder, { provider: "deepseek", id: "deepseek-chat", thinkingLevel: "high" });
		assert.equal(settings.agent.models.visualMaker, undefined);
		assert.deepEqual(resolveRoleSpec("pdfReader", { ...input, models: { vision: { model: { provider: "openai", id: "gpt-4.1" } } } }), {
			provider: "openai", id: "gpt-4.1", thinkingLevel: undefined,
		});
	});

	it("role overrides win field-by-field and incomplete pins do not invent a model", () => {
		const slots = { cheap: { model: { provider: "zai", id: "glm-5" }, thinkingLevel: "high" as const } };
		assert.deepEqual(resolveModelSpec("researcher", { model: { provider: "openrouter", id: "qwen/qwen" } }, slots), {
			provider: "openrouter", id: "qwen/qwen", thinkingLevel: "high",
		});
		assert.deepEqual(resolveModelSpec("researcher", { thinkingLevel: "max" }, slots), {
			provider: "zai", id: "glm-5", thinkingLevel: "max",
		});
		assert.equal(resolveModelSpec("researcher", { thinkingLevel: "max" }, {}), undefined);
		assert.equal(resolveSlot({ thinkingLevel: "high" }), null);
	});

	it("conversation selection prefers the session model and uses the strong slot as fallback", () => {
		assert.equal(resolveConversationSpec(undefined, null), null);
		assert.deepEqual(resolveConversationSpec(undefined, { provider: "openai", id: "gpt-4.1" }), {
			provider: "openai", id: "gpt-4.1", thinkingLevel: undefined,
		});
		assert.deepEqual(resolveConversationSpec({ model: { provider: "deepseek", id: "deepseek-chat" }, thinkingLevel: "high" }, null), {
			provider: "deepseek", id: "deepseek-chat", thinkingLevel: "high",
		});
	});

	it("settings sanitizer drops invalid model fields but keeps valid provider and visual preferences", () => {
		const parsed = sanitizeUserSettings({
			version: 1,
			models: { strong: { model: { provider: "openai", id: "gpt-4.1" } } },
			agent: { models: { researcher: { model: { provider: "deepseek", id: "chat" } } }, tools: { research: false } },
			appearance: { theme: "default", proseFontSize: 18 },
			graph: { enabled: true },
		});
		assert.ok(parsed);
		assert.deepEqual(parsed.models?.strong?.model, { provider: "openai", id: "gpt-4.1" });
		assert.deepEqual(parsed.agent?.models?.researcher?.model, { provider: "deepseek", id: "chat" });
		assert.equal(parsed.agent?.tools?.research, false);
		assert.equal(parsed.appearance?.proseFontSize, 18);
		assert.equal(Object.hasOwn(parsed, "graph"), false, "retired settings are not restored from old records");
	});
});