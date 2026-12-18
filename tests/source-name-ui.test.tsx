import assert from "node:assert/strict";
import { it } from "node:test";
import { branchTitle } from "../src/core/branches.ts";

it("branch titles collapse whitespace before displaying the learner's question", () => {
	assert.equal(branchTitle(1, "  Why\n\tuse   a limit?  "), "分支 1 · Why use a limit?");
});