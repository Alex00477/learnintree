import assert from "node:assert/strict";
import { it } from "node:test";
import { sanitizeUserSettings } from "../src/core/settings.ts";

it("settings accept current learning and provider preferences while dropping the retired graph settings", () => {
	const settings = sanitizeUserSettings({
		version: 1,
		general: { autoUpdate: false },
		agent: { workerRequestConcurrency: 4, models: { researcher: { thinkingLevel: "high" } } },
		models: { strong: { model: { provider: "deepseek", id: "chat" } } },
		graph: { enabled: true, extractionChunkTokens: 6000 },
	});
	assert.ok(settings);
	assert.equal(settings.general?.autoUpdate, false);
	assert.equal(settings.agent?.workerRequestConcurrency, 4);
	assert.deepEqual(settings.models?.strong?.model, { provider: "deepseek", id: "chat" });
	assert.equal("graph" in settings, false);
});