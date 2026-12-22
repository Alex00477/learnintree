import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createReplyAnnotationStore } from "../src/store/reply-annotations.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-reply-annotations-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe("built-in reply annotations", () => {
	it("migrates legacy adaptive-review notes and keeps the legacy file", () => {
		const filePath = path.join(root, "reply-annotations.json");
		const legacyFilePath = path.join(root, "core-plugin-data", "adaptive-review", "adaptive-review.json");
		fs.mkdirSync(path.dirname(legacyFilePath), { recursive: true });
		const legacy = { version: 1, annotations: { session_a: { message_a: { summary: "旧总结", doubt: "旧疑惑", updatedAt: 42 } } } };
		fs.writeFileSync(legacyFilePath, JSON.stringify(legacy));
		const before = fs.readFileSync(legacyFilePath, "utf8");
		const store = createReplyAnnotationStore({ filePath, legacyFilePath });
		assert.deepEqual(store.get("session_a")["message_a"], { summary: "旧总结", doubt: "旧疑惑", updatedAt: 42 });
		assert.equal(fs.readFileSync(legacyFilePath, "utf8"), before);
		assert.equal(JSON.parse(fs.readFileSync(filePath, "utf8")).legacyAdaptiveReviewMigrated, true);
	});

	it("updates one field, preserves the other, and removes an empty note", () => {
		const filePath = path.join(root, "field-reply-annotations.json");
		const legacyFilePath = path.join(root, "missing-legacy.json");
		const store = createReplyAnnotationStore({ filePath, legacyFilePath });
		store.save("session_b", "message_b", { summary: "总结", doubt: "疑惑" });
		const updated = store.save("session_b", "message_b", { summary: "新总结" });
		assert.equal(updated.summary, "新总结");
		assert.equal(updated.doubt, "疑惑");
		assert.equal(typeof updated.updatedAt, "number");
		store.save("session_b", "message_b", { summary: "", doubt: "" });
		assert.deepEqual(store.get("session_b"), {});
	});
});
