import assert from "node:assert/strict";
import { it } from "node:test";
import { branchContextWasAdded, branchPrompt } from "../src/core/branches.ts";
import { newBranchContextMessage, newUserMessage } from "../src/core/native-messages.ts";

it("a branch begins with private instructions immediately before its learner question", () => {
	const context = newBranchContextMessage(branchPrompt({ parentChatId: "parent", rootChatId: "root", kind: "explanation", createdAt: "now" }));
	const question = newUserMessage("Why is the limit used here?");
	assert.equal(context.customType, "branch-context");
	assert.equal(context.display, false);
	assert.equal(branchContextWasAdded([context, question]), true);
});

it("ordinary session history without a branch marker remains unchanged", () => {
	assert.equal(branchContextWasAdded([newUserMessage("Continue the lesson.")]), false);
});