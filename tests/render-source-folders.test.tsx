import assert from "node:assert/strict";
import { it } from "node:test";
import { branchColorOf, branchPrompt, branchTitle } from "../src/core/branches.ts";
import { folderDeleteCopy } from "../components/delete-session-dialog.tsx";

it("branch rows use a stable parent-aware title and plan/practice color", () => {
	const branch = { parentChatId: "lesson", rootChatId: "lesson", kind: "explanation" as const, createdAt: "now" };
	assert.equal(branchTitle(1, "为什么 does this step work?"), "分支 1 · 为什么 does this step work?");
	assert.equal(branchColorOf(branch, false), "black");
	assert.equal(branchColorOf(branch, true), "green");
	assert.equal(branchColorOf({ ...branch, kind: "practice" }, false), "blue");
});

it("folder deletion wording describes session movement and folder contents", () => {
	const copy = folderDeleteCopy({ sessions: 2, subfolders: 1, notes: 0, parentName: "Course" });
	assert.match(copy.body, /2 sessions and 1 subfolder/);
	assert.doesNotMatch(copy.body, /graph|knowledge map|extraction/i);
});

it("branch prompts keep context and plans local to each branch", () => {
	const prompt = branchPrompt({ parentChatId: "lesson", rootChatId: "lesson", kind: "explanation", createdAt: "now" });
	assert.match(prompt, /selected learning context/);
	assert.match(prompt, /Only a plan created in this branch belongs here/);
});