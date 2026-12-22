import { getChat, getReplyAnnotations, saveReplyAnnotation } from "@/src/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChat(id)) return Response.json({ error: "Not found" }, { status: 404 });
	return Response.json({ annotations: getReplyAnnotations(id) });
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const chat = getChat(id);
	if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	const body = await request.json().catch(() => null) as { messageId?: unknown; summary?: unknown; doubt?: unknown } | null;
	if (!body || typeof body.messageId !== "string" || !body.messageId || body.messageId.length > 512) {
		return Response.json({ error: "Invalid reply annotation target" }, { status: 400 });
	}
	if (!chat.messages.some(message => message.role === "assistant" && message.id === body.messageId)) {
		return Response.json({ error: "找不到对应的模型回复。" }, { status: 404 });
	}
	const patch: { summary?: string; doubt?: string } = {};
	for (const field of ["summary", "doubt"] as const) {
		if (!Object.hasOwn(body, field)) continue;
		const value = body[field];
		if (typeof value !== "string" || value.length > 20_000) {
			return Response.json({ error: `${field === "summary" ? "总结" : "疑惑点"}须为不超过 20000 字符的文本。` }, { status: 400 });
		}
		patch[field] = value;
	}
	if (!Object.keys(patch).length) return Response.json({ error: "No annotation field supplied" }, { status: 400 });
	return Response.json({ annotation: saveReplyAnnotation(id, body.messageId, patch) });
}
