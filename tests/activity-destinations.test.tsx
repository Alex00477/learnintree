import React, { act } from "react";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import type { ActivityFeed } from "../components/activity-dock.tsx";

const directory = mkdtempSync(join(tmpdir(), "lh-activity-destinations-"));
process.env.LH_DATA_DIR = join(directory, "data");
process.env.LH_AUTH_FILE = join(directory, "auth.json");
process.env.HOME = join(directory, "home");
process.env.PI_CODING_AGENT_DIR = join(directory, "pi");
mkdirSync(process.env.HOME, { recursive: true });
writeFileSync(process.env.LH_AUTH_FILE, "{}");
after(() => rmSync(directory, { recursive: true, force: true }));

const { GET } = await import("../app/api/activity/route.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { ActivitySection } = await import("../components/activity-dock.tsx");

test("the activity feed links a running job to its saved session", async () => {
	const chat = chatStore.createChat("Lesson");
	const job = jobStore.createJob({ kind: "research", chatId: chat.id, toolCallId: "fixture" });
	const response = await GET();
	assert.equal(response.status, 200);
	const feed = await response.json() as ActivityFeed;
	assert.ok(feed.jobs.some(row => row.id === job.id));

	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({
		React, self: dom.window, window: dom.window, document: dom.document,
		Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const root = createRoot(dom.document.getElementById("root")!);
	try {
		await act(async () => root.render(<ActivitySection feed={feed} />));
		const row = dom.document.querySelector(`[data-activity-id="${job.id}"]`);
		assert.ok(row);
		await act(async () => row!.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
		assert.equal(row!.querySelector("[data-testid='activity-blob-detail'] a")?.getAttribute("href"), `/chat/${chat.id}`);
		assert.ok(chatStore.getChat(chat.id));
	} finally {
		await act(async () => root.unmount());
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	}
});