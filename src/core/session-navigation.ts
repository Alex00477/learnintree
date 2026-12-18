import type { LhViewMessage } from "./view.ts";

/** Stable transcript anchor for native message IDs. */
export function messageAnchorId(messageId: string): string {
	return `message-${messageId}`;
}

/** Decode only hashes emitted by messageAnchorId; malformed escapes are ignored. */
export function messageIdFromHash(hash: string): string | null {
	if (!hash.startsWith("#message-") || hash.length <= "#message-".length) return null;
	try { return decodeURIComponent(hash.slice("#message-".length)) || null; }
	catch { return null; }
}

/** Text-part IDs are `<native-message-id>-tN`; preserve IDs containing -t. */
export function textPartMessageId(partId: string | undefined): string | null {
	if (!partId) return null;
	const match = /^(.*)-t\d+$/.exec(partId);
	return match?.[1] || null;
}

/** First nonblank rendered prose part in each native assistant message. */
export function firstSourceTextParts(view: readonly LhViewMessage[]): Map<string, string> {
	const result = new Map<string, string>();
	for (const message of view) {
		if (message.role !== "assistant") continue;
		for (const part of message.parts) {
			if (part.type !== "text" || typeof part.text !== "string" || !part.text.trim()) continue;
			const sourceId = typeof part.sourceMessageId === "string" ? part.sourceMessageId : textPartMessageId(part.id);
			if (sourceId && !result.has(sourceId) && typeof part.id === "string") result.set(sourceId, part.id);
		}
	}
	return result;
}
