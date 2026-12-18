import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, it } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-session-organization-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");
const { GET, POST } = await import("../app/api/sources/route.ts");
const { stores } = await import("../src/server/stores.ts");
const { SOURCE_ORGANIZATION_FILE } = await import("../config.ts");
beforeEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(root); fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}\n"); });
after(() => fs.rmSync(root, { recursive: true, force: true }));
const change = (action: unknown) => POST(new Request("http://localhost/api/sources", {
	method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action),
}));

it("GET inventories teaching and practice sessions without creating organization metadata", async () => {
	const empty = await GET();
	assert.equal(empty.status, 200);
	assert.deepEqual((await empty.json()).sources, []);
	assert.equal(fs.existsSync(SOURCE_ORGANIZATION_FILE), false);
	const lesson = stores.chatStore.createChat("Main lesson");
	const practice = stores.chatStore.createChat("Practice session", "practice");
	const directory = await (await GET()).json();
	assert.deepEqual(directory.sources.map((source: { id: string; chatKind: string }) => [source.id, source.chatKind]).sort(), [
		[lesson.id, undefined], [practice.id, "practice"],
	].sort());
});

it("creates folders, moves and renames sessions, and retains stable placement IDs", async () => {
	const lesson = stores.chatStore.createChat("Original title");
	const created = await (await change({ action: "create-folder", name: "Calculus", parentId: null })).json();
	const folderId = created.createdFolderId as string;
	assert.ok(folderId);
	assert.equal((await change({ action: "move", kind: "source", id: lesson.id, parentId: folderId })).status, 200);
	assert.equal((await change({ action: "rename-folder", id: folderId, name: "Limits" })).status, 200);
	assert.equal((await change({ action: "rename-source", id: lesson.id, name: "Limit lesson" })).status, 200);
	const directory = await (await GET()).json();
	assert.equal(directory.organization.folders.find((folder: { id: string }) => folder.id === folderId).name, "Limits");
	assert.equal(directory.organization.placements[lesson.id].folderId, folderId);
	assert.equal(directory.sources.find((source: { id: string }) => source.id === lesson.id).label, "Limit lesson");
	assert.equal(stores.chatStore.getChat(lesson.id)?.title, "Limit lesson");
});

it("rejects folder cycles and stale session IDs without changing the directory", async () => {
	const created = await (await change({ action: "create-folder", name: "A", parentId: null })).json();
	const folderId = created.createdFolderId as string;
	const nested = await (await change({ action: "create-folder", name: "B", parentId: folderId })).json();
	const nestedId = nested.createdFolderId as string;
	assert.equal((await change({ action: "move", kind: "folder", id: folderId, parentId: nestedId })).status, 400);
	assert.equal((await change({ action: "move", kind: "source", id: "missing-session", parentId: folderId })).status, 400);
	assert.equal((await change({ action: "delete-folder", id: folderId })).status, 400, "non-empty folders require contents to be moved first");
});

it("rejects malformed requests and preserves corrupt or newer organization bytes", async () => {
	const created = await change({ action: "create-folder", name: "Persisted", parentId: null });
	assert.equal(created.status, 200);
	for (const body of ["{", "x".repeat(65537)]) {
		assert.equal((await POST(new Request("http://localhost/api/sources", { method: "POST", body }))).status, 400);
	}
	const before = fs.readFileSync(SOURCE_ORGANIZATION_FILE, "utf8");
	try {
		for (const invalid of ["{", '{"version":2,"folders":[],"placements":{}}']) {
			fs.writeFileSync(SOURCE_ORGANIZATION_FILE, invalid);
			assert.equal((await GET()).status, 500);
			assert.equal((await change({ action: "create-folder", name: "Do not overwrite", parentId: null })).status, 500);
			assert.equal(fs.readFileSync(SOURCE_ORGANIZATION_FILE, "utf8"), invalid);
		}
	} finally { fs.writeFileSync(SOURCE_ORGANIZATION_FILE, before); }
});