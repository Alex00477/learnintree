import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, it } from "node:test";
import { folderDeletionScope } from "../src/core/session-folders.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-folder-deletion-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");
const { DELETE } = await import("../app/api/sources/folders/[id]/route.ts");
const { stores } = await import("../src/server/stores.ts");
const { sourceDirectory } = await import("../src/server/source-organization.ts");
const { beginTurn, endTurn } = await import("../src/server/turn-liveness.ts");
beforeEach(() => { fs.rmSync(root, { recursive: true, force: true }); fs.mkdirSync(root); fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}\n"); });
after(() => fs.rmSync(root, { recursive: true, force: true }));

const scopeOf = (id: string) => folderDeletionScope(sourceDirectory.read(), id);
const remove = (id: string, scope: unknown = scopeOf(id)) => DELETE(
	new Request(`http://localhost/api/sources/folders/${id}`, { method: "DELETE", body: JSON.stringify(scope), headers: { "Content-Type": "application/json" } }),
	{ params: Promise.resolve({ id }) },
);
function setup() {
	const lesson = stores.chatStore.createChat("Nested lesson");
	const practice = stores.chatStore.createChat("Practice branch", "practice");
	const keep = stores.chatStore.createChat("Other lesson");
	stores.sourceOrganizationStore.write({ version: 1, folders: [
		{ id: "top", name: "Top", parentId: null, createdAt: "now" },
		{ id: "target", name: "Target", parentId: "top", createdAt: "now" },
		{ id: "nested", name: "Nested", parentId: "target", createdAt: "now" },
		{ id: "sibling", name: "Sibling", parentId: "top", createdAt: "now" },
	], placements: {
		[lesson.id]: { folderId: "nested" }, [practice.id]: { folderId: "target" }, [keep.id]: { folderId: "sibling" },
	} });
	return { lesson, practice, keep };
}

it("deletes a folder subtree and its sessions while keeping siblings and their placements", async () => {
	const { lesson, practice, keep } = setup();
	const response = await remove("target");
	assert.equal(response.status, 200);
	const result = await response.json() as { deletedChatIds: string[]; organization: { folders: { id: string }[]; placements: Record<string, { folderId: string | null }> } };
	assert.deepEqual(new Set(result.deletedChatIds), new Set([lesson.id, practice.id]));
	assert.equal(stores.chatStore.getChat(lesson.id), null);
	assert.equal(stores.chatStore.getChat(practice.id), null);
	assert.ok(stores.chatStore.getChat(keep.id));
	assert.deepEqual(result.organization.folders.map(folder => folder.id), ["top", "sibling"]);
	assert.deepEqual(result.organization.placements, { [keep.id]: { folderId: "sibling" } });
});

it("refuses to delete a folder containing a live session turn", async () => {
	const { lesson } = setup();
	const scope = scopeOf("target");
	assert.ok(scope);
	assert.equal(beginTurn(lesson.id), true);
	try {
		const response = await remove("target", scope);
		assert.equal(response.status, 409);
		assert.ok(stores.chatStore.getChat(lesson.id));
		assert.ok(sourceDirectory.read().organization.folders.some(folder => folder.id === "target"));
	} finally { endTurn(lesson.id); }
});

it("rejects a reviewed scope after a session has moved out", async () => {
	const { lesson } = setup();
	const reviewed = scopeOf("target");
	assert.ok(reviewed);
	sourceDirectory.change({ action: "move", kind: "source", id: lesson.id, parentId: "sibling" });
	const response = await remove("target", reviewed);
	assert.equal(response.status, 409);
	assert.ok(stores.chatStore.getChat(lesson.id));
	assert.ok(sourceDirectory.read().organization.folders.some(folder => folder.id === "target"));
});

it("validates missing and malformed deletion scopes", async () => {
	setup();
	assert.equal((await remove("target", null)).status, 400);
	assert.equal((await remove("missing", { parentId: null, folderIds: ["missing"], chatIds: [], noteIds: [] })).status, 404);
});