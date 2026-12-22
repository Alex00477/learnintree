import { notFound } from "next/navigation";
import { Chat } from "@/components/chat";
import { branchDisplayTitle, slotsConfigured } from "@/src/core";
import { branchPathForChat, compactionInFlight, getChat, isTurnRunning, readSettingsRecord, turnFailure } from "@/src/server";

export const dynamic = "force-dynamic";

export default async function ChatPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{ prompt?: string; view?: string; turn?: string; panel?: string; draft?: string }>;
}) {
	const [{ id }, { prompt, view, turn, panel, draft }] = await Promise.all([params, searchParams]);
	const chat = getChat(id);
	if (!chat) notFound();
	// The persistent setup CTA's seed (BYOK, owner 2026-09-22): slotsConfigured
	// over the settings record, server-read — the same gate home/new read. The
	// server's 503 stays the truth; this only decides whether the pill rides.
	const record = readSettingsRecord();
	const branchPath = chat.branch ? branchPathForChat(chat.id) : undefined;
	return (
		<Chat
			key={chat.id}
			chatId={chat.id}
			title={branchDisplayTitle(chat.title, branchPath)}
			kind={chat.kind ?? "teach"}
			// Wave D: the record IS native agent history — the client view is
				// derived app-side (core/view.ts projectView; GET serves the same
				// native messages).
				initialMessages={chat.messages}
			initialError={turnFailure(chat.id)}
			initialConfigured={slotsConfigured(record?.models)}
			initialPrompt={prompt}
			treeView={view === "tree"}
			treeOnly={view === "tree" && panel === "tree"}
			treeDraft={view === "tree" && draft === "1"}
			selectedMessageId={turn}
			// A teacher turn that outlived its client: the remounted view must
			// attach (busy shimmer + poll), never resurrect the stale record.
			initiallyInFlight={isTurnRunning(chat.id)}
			initiallyCompacting={compactionInFlight(chat.id)}
		/>
	);
}
