import { createBranch, getChat } from "@/src/server";
import type { ChatBranchKind, PracticeBranchSettings } from "@/src/core";

function parsePractice(value: unknown): PracticeBranchSettings | undefined {
	if (!value || typeof value !== "object") return undefined;
	const raw = value as Record<string, unknown>;
	const types = Array.isArray(raw.types) ? raw.types.filter((entry): entry is string => typeof entry === "string").slice(0, 12) : undefined;
	const count = typeof raw.count === "number" && Number.isInteger(raw.count) && raw.count > 0 && raw.count <= 50 ? raw.count : undefined;
	return {
		...(typeof raw.difficulty === "string" && raw.difficulty.trim() ? { difficulty: raw.difficulty.trim() } : {}),
		...(types?.length ? { types } : {}),
		...(count !== undefined ? { count } : {}),
		...(typeof raw.focus === "string" && raw.focus.trim() ? { focus: raw.focus.trim() } : {}),
	};
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const parent = getChat(id);
	if (!parent) return Response.json({ error: "Not found" }, { status: 404 });
	const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
	const question = typeof body?.question === "string" ? body.question.trim() : "";
	if (!question) return Response.json({ error: "question must be a non-empty string" }, { status: 400 });
	const kind: ChatBranchKind = body?.kind === "practice" ? "practice" : "explanation";
	const sourceMessageId = typeof body?.sourceMessageId === "string" && body.sourceMessageId ? body.sourceMessageId : undefined;
	if (sourceMessageId && !parent.messages.some(message => message.id === sourceMessageId)) {
		return Response.json({ error: "The selected message no longer exists" }, { status: 400 });
	}
	try {
		const branch = createBranch(id, { kind, sourceMessageId, practice: kind === "practice" ? parsePractice(body?.practice) : undefined, question });
		return Response.json({ id: branch.id, title: branch.title, branch: branch.branch });
	} catch (error) {
		console.error("branch creation failed", error);
		return Response.json({ error: "Could not create branch" }, { status: 500 });
	}
}
