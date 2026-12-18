import assert from "node:assert/strict";
import { it } from "node:test";
import type { ChatStore } from "../src/core/ports.ts";
import { createPluginLearningData } from "../src/server/plugin-learning.ts";

it("plugin learning capability exposes read-only native sessions", () => {
	const record = { id: "chat_a", createdAt: "2026-01-01", updatedAt: "2026-01-01", messages: [{ role: "user", content: "Learner thought", timestamp: 1 }], title: "Source" };
	const reader = createPluginLearningData({ directory: "/learning", isBusy: (id) => id === "chat_a", isCompacting: () => false,
		chatStore: { getChat: (id: string) => id === "chat_a" ? record : null, listChats: () => [{ id: "chat_a", kind: "teach" }] } as unknown as ChatStore,
	});
	assert.equal(reader.directory, "/learning");
	assert.deepEqual(reader.getSession("chat_a"), record);
	assert.equal(reader.getSession("missing"), null);
	assert.deepEqual(reader.listSessions(), [{ id: "chat_a", kind: "teach", busy: true, compacting: false }]);
	assert.throws(() => reader.getSession("../../auth"), /Invalid/);
	assert.deepEqual(Object.keys(reader).sort(), ["directory", "getSession", "listSessions"]);
});