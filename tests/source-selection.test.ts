import assert from "node:assert/strict";
import { it } from "node:test";
import { branchColorOf, branchPrompt, branchTitle } from "../src/core/branches.ts";

it("branch color distinguishes explanation plans from practice", () => {
	const explanation = { parentChatId: "p", rootChatId: "p", kind: "explanation" as const, createdAt: "now" };
	const practice = { ...explanation, kind: "practice" as const };
	assert.equal(branchColorOf(explanation, false), "black");
	assert.equal(branchColorOf(explanation, true), "green");
	assert.equal(branchColorOf(practice, false), "blue");
});

it("each branch prompt stays local and explains the selected context", () => {
	const explanation = { parentChatId: "p", rootChatId: "p", kind: "explanation" as const, createdAt: "now" };
	const practice = { ...explanation, kind: "practice" as const };
	assert.match(branchPrompt(explanation), /copied learning context/);
	assert.match(branchPrompt(explanation), /Only a plan created in this branch belongs here/);
	assert.match(branchPrompt(practice), /Ask the learner to respond before revealing solutions/);
});

it("branch names keep the requested label shape and cap long questions", () => {
	assert.equal(branchTitle(3, "Why use a limit here?"), "分支 3 · Why use a limit here?");
	assert.ok(branchTitle(1, "x".repeat(100)).endsWith("…"));
});