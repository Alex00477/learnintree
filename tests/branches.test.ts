import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-branches-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");
const { chatStore } = await import("../src/store/chats.ts");
const { branchColorOf, branchContextWasAdded, branchDisplayTitle, branchPathMap, branchPrompt, branchTitle } = await import("../src/core/branches.ts");
const { newUserMessage } = await import("../src/core/native-messages.ts");
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe("learning branches", () => {
	it("copies the selected transcript prefix and keeps later parent and branch messages separate", () => {
		const parent = chatStore.createChat("Main lesson");
		const anchor = newUserMessage("We are studying limits.");
		const later = newUserMessage("The parent continued with derivatives.");
		chatStore.saveMessages(parent.id, [anchor, later]);

		const branch = chatStore.createBranch(parent.id, {
			kind: "explanation", sourceMessageId: anchor.id, question: "Why does the limit exist here?",
		});
		assert.equal(branch.branch?.parentChatId, parent.id);
		assert.equal(branch.branch?.rootChatId, parent.id);
		assert.deepEqual(branch.messages.filter(message => message.role === "user").map(message => message.role === "user" && message.content), [
			anchor.content, "Why does the limit exist here?",
		]);
		assert.equal(branch.messages.some(message => message.id === later.id), false, "the fork starts at its selected message");
		const contextIndex = branch.messages.findIndex(message => message.role === "custom" && message.customType === "branch-context");
		const questionIndex = branch.messages.findIndex(message => message.role === "user" && message.content === "Why does the limit exist here?");
		assert.ok(contextIndex >= 0 && contextIndex < questionIndex, "branch instructions directly precede the learner's opening question");
		assert.equal(branch.tree, undefined, "the new branch starts without inheriting the parent's plan");

		chatStore.saveMessages(parent.id, [anchor, later, newUserMessage("Parent-only continuation")]);
		chatStore.saveMessages(branch.id, [...branch.messages, newUserMessage("Branch-only continuation")]);
		assert.equal(chatStore.getChat(parent.id)!.messages.some(message => message.role === "user" && message.content === "Branch-only continuation"), false);
		assert.equal(chatStore.getChat(branch.id)!.messages.some(message => message.role === "user" && message.content === "Parent-only continuation"), false);
	});

	it("uses the branch opening prompt, title, and visual kind consistently", () => {
		const branch = {
			parentChatId: "parent", rootChatId: "root", kind: "explanation" as const, createdAt: "now",
		};
		const prompt = branchPrompt(branch);
		assert.match(prompt, /copied learning context/);
		assert.match(prompt, /parent and sibling branches do not see this branch/);
		assert.match(prompt, /Do not resume or complete the parent plan/);
		assert.equal(branchContextWasAdded([{ role: "custom", customType: "branch-context" }]), true);
		assert.equal(branchContextWasAdded([{ role: "custom", customType: "plan-block" }]), false);
		assert.equal(branchTitle(2, "Why here?"), "分支 2 · Why here?");
		assert.equal(branchColorOf({ ...branch, kind: "practice" }, false), "blue");
		assert.equal(branchColorOf(branch, true), "green");
		assert.equal(branchColorOf(branch, false), "black");
	});

	it("derives hierarchical branch paths and shows them in default branch labels", () => {
		const chats = [
			{ id: "root", createdAt: "1" },
			{ id: "branch-1", createdAt: "2", branch: { parentChatId: "root", createdAt: "2" } },
			{ id: "nested-1", createdAt: "3", branch: { parentChatId: "branch-1", createdAt: "3" } },
			{ id: "nested-2", createdAt: "4", branch: { parentChatId: "branch-1", createdAt: "4" } },
			{ id: "branch-2", createdAt: "5", branch: { parentChatId: "root", createdAt: "5" } },
		];
		const paths = branchPathMap(chats);
		assert.equal(paths.get("branch-1"), "1");
		assert.equal(paths.get("nested-1"), "1.1");
		assert.equal(paths.get("nested-2"), "1.2");
		assert.equal(paths.get("branch-2"), "2");
		assert.equal(branchDisplayTitle("分支 1 · 继续解释", "1.1"), "分支 1.1 · 继续解释");
		assert.equal(branchDisplayTitle("自定义名称", "1.1"), "自定义名称");
		assert.equal(branchTitle("1.1", "继续解释"), "分支 1.1 · 继续解释");
	});
});