import assert from "node:assert/strict";
import { test } from "node:test";
import { buildConversationTree, conversationTreeEdgePath, conversationTreeNodeColor, conversationTreeNodeLabel, type SessionSnapshot, type TreeResponse } from "../components/conversation-tree.tsx";

const message = (id: string, text: string) => ({ id, role: "user" as const, text });

	test("rightward tree lays out sessions as vertical rows with straight rightward turns", () => {
	const main: SessionSnapshot = {
		id: "main", title: "Main", createdAt: "1", hasPlan: false,
		messages: [message("m1", "Main turn 1"), message("m2", "Main turn 2")],
	};
	const explanation: SessionSnapshot = {
		id: "explain", title: "Explain", createdAt: "2", hasPlan: false,
		branch: { parentChatId: "main", rootChatId: "main", sourceMessageId: "m1", kind: "explanation", createdAt: "2" },
		messages: [message("m1", "Main turn 1"), message("e1", "Explanation turn 1"), message("e2", "Explanation turn 2")],
	};
	const practice: SessionSnapshot = {
		id: "practice", title: "Practice", createdAt: "3", hasPlan: false,
		branch: { parentChatId: "main", rootChatId: "main", sourceMessageId: "m1", kind: "practice", createdAt: "3" },
		messages: [message("m1", "Main turn 1"), message("p1", "Practice turn")],
	};
	const response: TreeResponse = { rootId: "main", sessions: [main, explanation, practice] };
	const layout = buildConversationTree(response, new Set(["explain:e1"]), "right");
	const nodes = new Map(layout.nodes.map(node => [node.id, node]));
	const first = nodes.get("main:m1")!;
	const second = nodes.get("main:m2")!;
	const branchFirst = nodes.get("explain:e1")!;
	const branchSecond = nodes.get("explain:e2")!;
	const practiceFirst = nodes.get("practice:p1")!;

	assert.ok(second.x > first.x);
	assert.equal(second.y, first.y, "a session's turns share a horizontal row");
	assert.ok(branchFirst.y > first.y, "a branch occupies its own lower row");
	assert.equal(branchSecond.y, branchFirst.y);
	assert.ok(branchSecond.x > branchFirst.x);
	assert.ok(practiceFirst.y > branchFirst.y);
	assert.equal(conversationTreeNodeColor(first), "var(--foreground)");
	assert.equal(conversationTreeNodeColor(branchFirst), "#2f7b58");
	assert.equal(conversationTreeNodeColor(practiceFirst), "#3b82f6");
	assert.equal(conversationTreeEdgePath(first, second, "right"), `M ${first.x + 278} ${first.y} H ${second.x}`);
});

test("downward tree stacks each session and splits branches into separate side lanes", () => {
	const main: SessionSnapshot = {
		id: "main", title: "Main", createdAt: "1", hasPlan: false,
		messages: [message("m1", "Main turn 1"), message("m2", "Main turn 2")],
	};
	const explanation: SessionSnapshot = {
		id: "explain", title: "Explain", createdAt: "2", hasPlan: false,
		branch: { parentChatId: "main", rootChatId: "main", sourceMessageId: "m1", kind: "explanation", createdAt: "2" },
		messages: [message("m1", "Main turn 1"), message("e1", "Explanation turn 1"), message("e2", "Explanation turn 2")],
	};
	const practice: SessionSnapshot = {
		id: "practice", title: "Practice", createdAt: "3", hasPlan: false,
		branch: { parentChatId: "main", rootChatId: "main", sourceMessageId: "m1", kind: "practice", createdAt: "3" },
		messages: [message("m1", "Main turn 1"), message("p1", "Practice turn")],
	};
	const layout = buildConversationTree({ rootId: "main", sessions: [main, explanation, practice] }, new Set(), "down");
	const nodes = new Map(layout.nodes.map(node => [node.id, node]));
	const first = nodes.get("main:m1")!;
	const second = nodes.get("main:m2")!;
	const branchFirst = nodes.get("explain:e1")!;
	const branchSecond = nodes.get("explain:e2")!;
	const practiceFirst = nodes.get("practice:p1")!;

	assert.equal(second.x, first.x);
	assert.ok(second.y > first.y, "main-line turns extend downward");
	assert.ok(branchFirst.x > first.x, "a branch occupies a side lane");
	assert.ok(branchFirst.y > first.y, "a branch begins below its source turn");
	assert.equal(branchSecond.x, branchFirst.x);
	assert.ok(branchSecond.y > branchFirst.y, "branch turns extend downward");
	assert.ok(practiceFirst.x > branchFirst.x, "sibling branches use separate side lanes");
	assert.equal(conversationTreeEdgePath(first, second, "down"), `M ${first.x + 139} ${first.y + 75} V ${second.y - 75}`);
});

test("branch paths identify sibling branches at each level and labels use the global round", () => {
	const main: SessionSnapshot = {
		id: "main", title: "Main", createdAt: "1", hasPlan: false,
		messages: [message("m1", "Main turn 1")],
	};
	const firstBranch: SessionSnapshot = {
		id: "branch-1", title: "分支 1 · 第一分支", createdAt: "2", hasPlan: false,
		branch: { parentChatId: "main", rootChatId: "main", sourceMessageId: "m1", kind: "explanation", createdAt: "2" },
		messages: [message("m1", "Main turn 1"), message("b1", "Branch turn 1"), message("b2", "Branch turn 2")],
	};
	const nestedFirst: SessionSnapshot = {
		id: "nested-1", title: "分支 1 · First nested", createdAt: "3", hasPlan: false,
		branch: { parentChatId: "branch-1", rootChatId: "main", sourceMessageId: "b1", kind: "explanation", createdAt: "3" },
		messages: [message("m1", "Main turn 1"), message("b1", "Branch turn 1"), message("n1", "First nested branch")],
	};
	const nestedSecond: SessionSnapshot = {
		id: "nested-2", title: "分支 2 · 买房意愿由股价决定", createdAt: "4", hasPlan: false,
		branch: { parentChatId: "branch-1", rootChatId: "main", sourceMessageId: "b2", kind: "explanation", createdAt: "4" },
		messages: [message("m1", "Main turn 1"), message("b1", "Branch turn 1"), message("b2", "Branch turn 2"), message("n2", "买房意愿由股价决定")],
	};	
	const layout = buildConversationTree({ rootId: "main", sessions: [main, firstBranch, nestedFirst, nestedSecond] });
	const node = layout.nodes.find(turn => turn.id === "nested-2:n2")!;
	assert.equal(node.depth + 1, 4);
	assert.equal(node.branchPath, "1.2");
	assert.equal(conversationTreeNodeLabel(node), "4-分支1.2-买房意愿由股价决定");
});

test("an explanation branch with its own plan uses the main-line ink", () => {
	const branch: SessionSnapshot = {
		id: "planned", title: "Planned branch", createdAt: "2", hasPlan: true,
		branch: { parentChatId: "main", rootChatId: "main", sourceMessageId: "m1", kind: "explanation", createdAt: "2" },
		messages: [message("m1", "Main turn"), message("p1", "Planned explanation")],
	};
	const layout = buildConversationTree({
		rootId: "main",
		sessions: [
			{ id: "main", title: "Main", createdAt: "1", hasPlan: false, messages: [message("m1", "Main turn")] },
			branch,
		],
	});
	assert.equal(conversationTreeNodeColor(layout.nodes.find(node => node.id === "planned:p1")!), "var(--foreground)");
});
