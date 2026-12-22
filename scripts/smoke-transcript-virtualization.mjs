import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const root = path.resolve(import.meta.dirname, "..");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "lh-transcript-window-"));
const chrome = process.env.CHROME_PATH ?? [
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
	"/usr/bin/google-chrome", "/usr/bin/chromium",
].find(file => fs.existsSync(file));
assert.ok(chrome, "Set CHROME_PATH to a local browser executable.");
const probe = http.createServer();
await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const server = spawn(process.execPath, [path.join(root, ".next/standalone/server.js")], {
	cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
	env: { ...process.env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port), LH_DATA_DIR: data, LH_AUTH_FILE: path.join(data, "auth.json") },
});
let output = "";
server.stdout.on("data", chunk => { output = (output + chunk).slice(-20_000); });
server.stderr.on("data", chunk => { output = (output + chunk).slice(-20_000); });
let browser;
try {
	const base = "http://127.0.0.1:" + port;
	for (let tries = 0; ; tries++) {
		try { if ((await fetch(base + "/api/settings")).ok) break; } catch { /* Starting. */ }
		assert.ok(tries < 150 && server.exitCode === null, output);
		await new Promise(resolve => setTimeout(resolve, 200));
	}
	const response = await fetch(base + "/api/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "会话窗口验证" }) });
	assert.equal(response.status, 200);
	const { id: chatId } = await response.json();
	const messages = [];
	for (let turn = 0; turn < 160; turn++) {
		messages.push({ id: "virtual-u-" + turn, role: "user", content: turn === 0 ? "VERY_OLD_SEARCH_MARKER: 历史消息定位测试" : ("历史问题第 " + turn + " 轮。 ").repeat(3), timestamp: turn * 2 + 1 });
		messages.push({ id: "virtual-a-" + turn, role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture", content: [{ type: "text", text: turn === 0 ? "早期回答包含独立标记。" : ("历史回答第 " + turn + " 轮。 ").repeat(12) }], stopReason: "stop", timestamp: turn * 2 + 2 });
	}
	fs.writeFileSync(path.join(data, "chats", chatId + ".json"), JSON.stringify({ id: chatId, title: "会话窗口验证", createdAt: new Date(0).toISOString(), updatedAt: new Date().toISOString(), messages, version: 3 }));
	browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
	const page = await browser.newPage();
	await page.setViewport({ width: 1280, height: 900 });
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(base + "/chat/" + encodeURIComponent(chatId), { waitUntil: "networkidle2" });
	await page.waitForSelector('[data-transcript-row-state="deferred"]');
	const initial = await page.evaluate(() => ({
		deferred: document.querySelectorAll('[data-transcript-row-state="deferred"]').length,
		rendered: document.querySelectorAll('[data-transcript-row-state="rendered"]').length,
		oldestHasAnchor: !!document.getElementById("message-virtual-u-0"),
		oldestHasContent: document.getElementById("message-virtual-u-0")?.innerText.includes("VERY_OLD_SEARCH_MARKER") ?? false,
	}));
	assert.ok(initial.deferred > 200, "most old rows should reserve scroll space without mounting rich message content");
	assert.ok(initial.rendered < 80, "the newest viewport and nearby overscan should render first");
	assert.equal(initial.oldestHasAnchor, true, "deferred rows keep stable message anchors");
	assert.equal(initial.oldestHasContent, false, "far-off transcript content starts deferred");
	await page.evaluate(() => { window.location.hash = "#message-virtual-u-0"; });
	await page.waitForFunction(() => document.getElementById("message-virtual-u-0")?.getAttribute("data-transcript-row-state") === "rendered");
	assert.ok(await page.$eval("[data-session-find-root]", element => element.innerText.includes("VERY_OLD_SEARCH_MARKER")), "jumping to the oldest message mounts its complete content");
	await page.evaluate(() => window.dispatchEvent(new CustomEvent("lh:kbd-find")));
	await page.waitForSelector('[data-testid="session-find"]');
	await page.type('[aria-label="在会话中查找"]', "VERY_OLD_SEARCH_MARKER");
	await page.waitForFunction(() => document.querySelector('[data-testid="session-find-count"]')?.textContent === "1/1");
	assert.equal(await page.$$eval('[data-transcript-row-state="deferred"]', rows => rows.length), 0, "opening full-session search mounts all history before indexing matches");
	assert.deepEqual(errors, []);
	console.log(JSON.stringify({ ok: true, initial, checks: "large transcript defers old rich content, preserves anchors and scroll space, mounts on deep-link, and restores full-text search" }));
} catch (error) {
	console.error(output);
	throw error;
} finally {
	await browser?.close();
	server.kill();
}
