import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-leaf-delete-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");
const { stores } = await import("../src/server/stores.ts");
const { deleteLeafChatNode, leafDeleteTargetId } = await import("../src/server/chats.ts");
const { newUserMessage } = await import("../src/core/native-messages.ts");
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe("conversation-tree leaf deletion", () => {
	it("truncates a terminal main-line turn but refuses an ancestor with a continuation", async () => {
		const chat = stores.chatStore.createChat("Main line");
		const first = newUserMessage("first turn");
		const last = newUserMessage("last turn");
		stores.chatStore.saveMessages(chat.id, [first, last]);

		const blocked = await deleteLeafChatNode(chat.id, first.id);
		assert.equal(blocked.ok, false);
		if (!blocked.ok) assert.equal(blocked.code, "not_leaf");

		const removed = await deleteLeafChatNode(chat.id, last.id);
		assert.equal(removed.ok, true);
		if (removed.ok) assert.equal(removed.kind, "truncated");
		assert.deepEqual(stores.chatStore.getChat(chat.id)?.messages.map(message => message.id), [first.id]);
	});

	it("removes a branch record when its only branch turn is deleted", async () => {
		const parent = stores.chatStore.createChat("Parent");
		const source = newUserMessage("source turn");
		stores.chatStore.saveMessages(parent.id, [source]);
		const branch = stores.chatStore.createBranch(parent.id, {
			kind: "explanation", sourceMessageId: source.id, question: "branch opening",
		});
		const opening = branch.messages.find(message => message.role === "user" && message.id !== source.id)!;

		const result = await deleteLeafChatNode(branch.id, opening.id);
		assert.equal(result.ok, true);
		if (result.ok) {
			assert.equal(result.kind, "deleted");
			assert.equal(result.parentChatId, parent.id);
		}
		assert.equal(stores.chatStore.getChat(branch.id), null);
		assert.ok(stores.chatStore.getChat(parent.id));
	});

	it("protects a turn that still anchors a branch", async () => {
		const parent = stores.chatStore.createChat("Parent with branch");
		const source = newUserMessage("branch source");
		stores.chatStore.saveMessages(parent.id, [source]);
		stores.chatStore.createBranch(parent.id, { kind: "explanation", sourceMessageId: source.id, question: "child" });

		const result = await deleteLeafChatNode(parent.id, source.id);
		assert.equal(result.ok, false);
		if (!result.ok) assert.equal(result.code, "not_leaf");
		assert.deepEqual(stores.chatStore.getChat(parent.id)?.messages.map(message => message.id), [source.id]);
	});

	it("reports the deletable final turn and leaves an empty branch without a target", async () => {
		const parent = stores.chatStore.createChat("Target parent");
		const source = newUserMessage("source turn");
		const last = newUserMessage("last turn");
		stores.chatStore.saveMessages(parent.id, [source, last]);
		assert.equal(leafDeleteTargetId(parent.id), last.id);

		const branch = stores.chatStore.createBranch(parent.id, { kind: "explanation", sourceMessageId: source.id, question: "opening" });
		const opening = branch.messages.find(message => message.role === "user" && message.id !== source.id)!;
		assert.equal(leafDeleteTargetId(branch.id), opening.id);

		const empty = stores.chatStore.createBranch(parent.id, { kind: "explanation", sourceMessageId: source.id });
		assert.equal(leafDeleteTargetId(empty.id), null, "inherited parent turns are not deletable from an empty branch");
	});
});
