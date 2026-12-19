import { deleteLeafChatNode, leafDeleteTargetId } from "@/src/server";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	return Response.json({ messageId: leafDeleteTargetId(id) });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const body = await req.json().catch(() => null) as { messageId?: unknown } | null;
	if (typeof body?.messageId !== "string" || !body.messageId) {
		return Response.json({ error: "缺少要删除的叶子结点。", code: "invalid_leaf" }, { status: 400 });
	}
	const outcome = await deleteLeafChatNode(id, body.messageId);
	if (!outcome.ok) {
		return Response.json({ error: outcome.error, code: outcome.code, ...("jobIds" in outcome ? { jobIds: outcome.jobIds } : {}) }, { status: outcome.status });
	}
	return Response.json(outcome);
}
