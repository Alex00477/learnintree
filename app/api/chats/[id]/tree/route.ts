import { getChat, getReplyAnnotationsForSessions, listBranchPathRecords } from "@/src/server";
import { userFacingTextOf, type ChatBranch, type LhMessage } from "@/src/core";

export interface TreeMessage {
	id: string;
	role: LhMessage["role"];
	customType?: string;
	text: string;
}

export interface ChatTreeSession {
	id: string;
	title: string;
	createdAt: string;
	branch?: Pick<ChatBranch, "parentChatId" | "rootChatId" | "sourceMessageId" | "kind" | "createdAt">;
	hasPlan: boolean;
	messages: TreeMessage[];
}

function treeTextOf(message: LhMessage): string {
	if (message.role === "toolResult") return "";
	if (message.role === "custom") {
		if (!message.display) return "";
		const details = message.details && typeof message.details === "object" ? message.details as Record<string, unknown> : null;
		const text = typeof details?.text === "string" ? details.text : message.content;
		return text.trim().slice(0, 1200);
	}
	return userFacingTextOf(message.content).join("\n").trim().slice(0, 1200);
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const current = getChat(id);
	if (!current) return Response.json({ error: "未找到这段对话。" }, { status: 404 });
	const rootId = current.branch?.rootChatId ?? current.id;
	const related = listBranchPathRecords().filter(chat => chat.id === rootId || chat.branch?.rootChatId === rootId);
	const sessions: ChatTreeSession[] = related.flatMap(chat => {
		const record = getChat(chat.id);
		return record ? [{
			id: record.id,
			title: record.title,
			createdAt: record.createdAt,
			...(record.branch ? { branch: {
				parentChatId: record.branch.parentChatId,
				rootChatId: record.branch.rootChatId,
				sourceMessageId: record.branch.sourceMessageId,
				kind: record.branch.kind,
				createdAt: record.branch.createdAt,
			} } : {}),
			hasPlan: !!record.tree?.nodes.length,
			messages: record.messages.map(message => ({
				id: message.id,
				role: message.role,
				...(message.role === "custom" ? { customType: message.customType } : {}),
				text: treeTextOf(message),
			})),
		}] : [];
	});
	sessions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	return Response.json({ rootId, sessions, annotations: getReplyAnnotationsForSessions(sessions.map(session => session.id)) });
}
