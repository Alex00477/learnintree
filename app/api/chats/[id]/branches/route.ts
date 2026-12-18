import { createBranch, getChat } from "@/src/server";
import type { ChatBranchKind, PracticeBranchSettings } from "@/src/core";

function parsePractice(value: unknown): PracticeBranchSettings | undefined {
	if (!value || typeof value !== "object") return undefined;
	const raw = value as Record<string, unknown>;
	const types = Array.isArray(raw.types) ? raw.types.filter((entry): entry is string => typeof entry === "string").slice(0, 12) : undefined;
	const count = typeof raw.count === "number" && Number.isInteger(raw.count) && raw.count > 0 && raw.count <= 50 ? raw.count : undefined;
	const questionGroups = Array.isArray(raw.questionGroups)
		? raw.questionGroups.slice(0, 16).flatMap((value) => {
			if (!value || typeof value !== "object") return [];
			const group = value as Record<string, unknown>;
			const groupCount = typeof group.count === "number" && Number.isInteger(group.count) && group.count > 0 && group.count <= 50 ? group.count : undefined;
			const groupTypes = Array.isArray(group.types) ? group.types.filter((entry): entry is string => typeof entry === "string").slice(0, 12) : [];
			if (groupCount === undefined || groupTypes.length === 0) return [];
			return [{
				count: groupCount,
				types: groupTypes,
				difficulty: typeof group.difficulty === "string" && group.difficulty.trim() ? group.difficulty.trim() : "medium",
				...(typeof group.focus === "string" && group.focus.trim() ? { focus: group.focus.trim() } : {}),
			}];
		})
		: undefined;
	return {
		...(questionGroups?.length ? { questionGroups } : {}),
		...(typeof raw.difficulty === "string" && raw.difficulty.trim() ? { difficulty: raw.difficulty.trim() } : {}),
		...(types?.length ? { types } : {}),
		...(count !== undefined ? { count } : {}),
		...(typeof raw.focus === "string" && raw.focus.trim() ? { focus: raw.focus.trim() } : {}),
	};
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const parent = getChat(id);
	if (!parent) return Response.json({ error: "未找到这段对话。" }, { status: 404 });
	const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
	const question = typeof body?.question === "string" ? body.question.trim() : "";
	const kind: ChatBranchKind = body?.kind === "practice" ? "practice" : "explanation";
	if (kind === "practice" && !question) return Response.json({ error: "请先填写练习分支的开场问题。" }, { status: 400 });
	const sourceMessageId = typeof body?.sourceMessageId === "string" && body.sourceMessageId ? body.sourceMessageId : undefined;
	if (sourceMessageId && !parent.messages.some(message => message.id === sourceMessageId)) {
		return Response.json({ error: "所选消息已不存在，请刷新后重试。" }, { status: 400 });
	}
	try {
		const branch = createBranch(id, { kind, sourceMessageId, practice: kind === "practice" ? parsePractice(body?.practice) : undefined, question });
		return Response.json({ id: branch.id, title: branch.title, branch: branch.branch });
	} catch (error) {
		console.error("branch creation failed", error);
		return Response.json({ error: "创建分支失败，请重试。" }, { status: 500 });
	}
}
