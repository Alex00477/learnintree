import assert from "node:assert/strict";
import { it } from "node:test";
import { branchColorOf, branchTitle } from "../src/core/branches.ts";

it("the replacement conversation tree labels and distinguishes branch kinds", () => {
	const explanation = { parentChatId: "root", rootChatId: "root", kind: "explanation" as const, createdAt: "now" };
	const practice = { ...explanation, kind: "practice" as const };
	assert.equal(branchTitle(2, "Why use an epsilon here?"), "分支 2 · Why use an epsilon here?");
	assert.equal(branchColorOf(explanation, true), "green");
	assert.equal(branchColorOf(practice, false), "blue");
});