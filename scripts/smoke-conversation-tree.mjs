import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const root = path.resolve(import.meta.dirname, "..");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "lh-tree-ui-"));
fs.cpSync(path.join(root, ".next/static"), path.join(root, ".next/standalone/.next/static"), { recursive: true, force: true });
if (fs.existsSync(path.join(root, "public"))) fs.cpSync(path.join(root, "public"), path.join(root, ".next/standalone/public"), { recursive: true, force: true });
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
	const createdResponse = await fetch(base + "/api/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "对话树交互验证" }) });
	assert.equal(createdResponse.status, 200);
	const created = await createdResponse.json();
	const chatId = created.id;
	browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
	const page = await browser.newPage();
	await page.setViewport({ width: 1500, height: 1000 });
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setRequestInterception(true);
	page.on("request", request => {
		const url = new URL(request.url());
		if (request.method() === "GET" && url.pathname.endsWith("/tree")) {
			const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120" viewBox="0 0 480 120"><rect x="4" y="4" width="472" height="112" rx="12" fill="#eef3f7" stroke="#8092a5"/><text x="240" y="68" text-anchor="middle" font-size="24">自适应 SVG</text></svg>';
			const fence = String.fromCharCode(96).repeat(3);
			const fixture = { rootId: chatId, sessions: [{ id: chatId, title: "Tree smoke", createdAt: "2026-12-22T00:00:00.000Z", hasPlan: false, messages: [
				{ id: "u1", role: "user", text: "第一轮问题" },
				{ id: "a1", role: "assistant", text: "**加粗预览**\n\n这段文字会随卡片宽度调整。阅读结果和图示都应该使用卡片当前的内容宽度。\n\n" + fence + "svg\n" + svg + "\n" + fence },
				{ id: "a1b", role: "assistant", text: Array.from({ length: 18 }, (_, index) => "第 " + (index + 1) + " 段：长内容应留在节点自己的滚动区域中，卡片调整宽度后文字与 SVG 都应随可用宽度重新排版。继续阅读时只移动节点内容，不改变画布缩放。重复文本用于覆盖较长的说明内容。" ).join("\n\n") },
				{ id: "u2", role: "user", text: "第二轮问题" },
				{ id: "a2", role: "assistant", text: "第二轮回答" },
			] }] };
			void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify(fixture) });
		} else void request.continue();
	});
	await page.goto(base + "/chat/" + encodeURIComponent(chatId) + "?view=tree", { waitUntil: "networkidle2" });
	await page.waitForSelector('[data-node-id="' + chatId + ':u1"]');
	await page.waitForSelector("[data-testid=md-svg] img");
	assert.ok(await page.$(".lh-prose strong"), "node preview uses the transcript Markdown renderer");
	const nodeSelector = '[data-node-id="' + chatId + ':u1"]';
	const initial = await page.$eval(nodeSelector, node => ({ card: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height, image: node.querySelector("[data-testid=md-svg] img")?.getBoundingClientRect().width ?? 0, text: node.querySelector(".lh-prose p")?.getBoundingClientRect().width ?? 0, contentHeight: node.querySelector("[data-testid=conversation-tree-node-content]").clientHeight, contentScrollHeight: node.querySelector("[data-testid=conversation-tree-node-content]").scrollHeight }));
	assert.ok(initial.contentScrollHeight > initial.contentHeight, "long node content has an internal scroll area");
	const resizeBox = await page.$eval(nodeSelector + " [data-testid=conversation-tree-node-resizer]", handle => { const box = handle.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
	await page.mouse.move(resizeBox.x, resizeBox.y);
	await page.mouse.down();
	await page.mouse.move(resizeBox.x + 90, resizeBox.y + 75, { steps: 6 });
	await page.mouse.up();
	await page.waitForFunction((id, previousWidth, previousHeight) => { const node = document.querySelector('[data-node-id="' + id + ':u1"]'); return node?.getBoundingClientRect().width > previousWidth && node?.getBoundingClientRect().height > previousHeight; }, {}, chatId, initial.card, initial.height);
	const enlarged = await page.$eval(nodeSelector, node => ({ card: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height, image: node.querySelector("[data-testid=md-svg] img")?.getBoundingClientRect().width ?? 0, text: node.querySelector(".lh-prose p")?.getBoundingClientRect().width ?? 0 }));
	assert.ok(enlarged.card > initial.card && enlarged.height > initial.height, "dragging the lower-right handle resizes the selected card in both dimensions");
	assert.ok(enlarged.image > initial.image && enlarged.image < enlarged.card, "SVG image width follows the card's available content width");
	assert.ok(enlarged.text > initial.text, "Markdown text block reflows against the resized card width");
	const contentSelector = nodeSelector + " [data-testid=conversation-tree-node-content]";
	const getCanvasScale = () => page.$eval('[aria-label="对话树画布"] > div[style*="scale("]', wrapper => Number(wrapper.style.transform.split("scale(")[1]?.split(")")[0]));
	const scaleBeforeContentWheel = await getCanvasScale();
	await page.$eval(contentSelector, content => { content.scrollTop = 0; });
	const contentBox = await page.$eval(contentSelector, content => { const box = content.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
	await page.mouse.move(contentBox.x, contentBox.y);
	await page.mouse.wheel({ deltaY: 180 });
	await page.waitForFunction(selector => document.querySelector(selector)?.scrollTop > 0, {}, contentSelector);
	const scaleAfterContentWheel = await getCanvasScale();
	assert.equal(scaleAfterContentWheel, scaleBeforeContentWheel, "wheeling over node content scrolls only its content");
	const canvasBox = await page.$eval('[aria-label="对话树画布"]', canvas => { const box = canvas.getBoundingClientRect(); return { x: box.right - 24, y: box.bottom - 24 }; });
	await page.mouse.move(canvasBox.x, canvasBox.y);
	await page.mouse.wheel({ deltaY: -120 });
	await page.waitForFunction(previous => { const wrapper = document.querySelector('[aria-label="对话树画布"] > div[style*="scale("]'); return Number(wrapper?.style.transform.split("scale(")[1]?.split(")")[0]) > previous; }, {}, scaleAfterContentWheel);
	await page.$eval("[data-testid=hide-conversation-panel]", button => button.click());
	try { await page.waitForSelector("[data-testid=show-conversation-from-tree]", { timeout: 5000 }); }
	catch (error) {
		console.error(JSON.stringify({ afterHideUrl: page.url(), hideButton: await page.$eval("[data-testid=hide-conversation-panel]", button => ({ disabled: button.disabled, text: button.textContent })).catch(() => null), treeOnlyButton: await page.$("[data-testid=show-conversation-from-tree]") !== null, body: await page.$eval("body", body => body.innerText.slice(0, 1200)).catch(() => "unavailable") }));
		throw error;
	}
	assert.equal(await page.$eval('[data-session-surface] > .hidden', element => getComputedStyle(element).display), "none");
	await page.$eval("[data-testid=show-conversation-from-tree]", button => button.click());
	await page.waitForSelector("[data-testid=hide-conversation-panel]");
	await page.$eval(nodeSelector + ' [aria-label="从此节点继续"]', button => button.click());
	try { await page.waitForSelector(nodeSelector + ' [role="menu"] button[role="menuitem"]', { timeout: 3000 }); }
	catch (error) { console.error(JSON.stringify(await page.$eval(nodeSelector, node => ({ buttons: [...node.querySelectorAll("button")].map(button => ({ label: button.getAttribute("aria-label"), expanded: button.getAttribute("aria-expanded"), text: button.textContent })), html: node.innerHTML.slice(-1800) })))); throw error; }
	assert.equal(await page.$eval(nodeSelector + ' [role="menu"]', menu => menu.textContent.includes("继续当前线路")), false, "non-terminal nodes do not offer continuation");
	await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find(button => button.textContent.includes("设置练习分支"))?.click());
	await page.waitForSelector('[data-testid="branch-create-dialog"]');
	await page.evaluate(() => [...document.querySelectorAll('[data-testid="branch-create-dialog"] button')].find(button => button.textContent.includes("取消"))?.click());
	await page.$eval(nodeSelector, node => node.querySelector("button[data-testid=conversation-tree-node]").focus());
	await page.keyboard.press("Tab");
	await page.waitForSelector(nodeSelector + ' [role="menu"]');
	await page.click(nodeSelector + ' [aria-label="从此节点继续"]');
	await page.$eval('[data-node-id="' + chatId + ':u2"]', node => node.querySelector("button[data-testid=conversation-tree-node]").focus());
	await page.keyboard.press("Enter");
	await page.waitForSelector(nodeSelector + ' [role="menu"]');
	assert.deepEqual(errors, []);
	await page.screenshot({ path: path.join(data, "conversation-tree.png"), fullPage: true });
	const terminalSelector = '[data-node-id="' + chatId + ':u2"]';
	await page.click(terminalSelector + ' [aria-label="从此节点继续"]');
	await page.waitForSelector(terminalSelector + ' [role="menu"] [role="menuitem"]');
	await page.click(terminalSelector + ' [role="menu"] [role="menuitem"]');
	await page.waitForSelector('[data-testid="conversation-tree-question-input"]');
	await page.type('[data-testid="conversation-tree-question-input"]', "从对话树节点直接提问");
	assert.equal(await page.$eval('[data-testid="conversation-tree-question-submit"]', button => button.disabled), false, "typing in the new node enables its ask action");
	await page.click('[data-testid="conversation-tree-question-submit"]');
	await page.waitForSelector('[data-testid="setup-dialog"]');
	assert.equal(await page.$eval('[data-testid="conversation-tree-question-input"]', input => input.value), "从对话树节点直接提问", "a refused send keeps the editable node draft");
	console.log(JSON.stringify({ ok: true, evidence: data, checks: "responsive SVG, corner-drag resize, node-only scrolling, canvas zoom, inline tree question draft and send path, hide/show conversation, practice dialog, keyboard shortcuts" }));
} catch (error) {
	console.error(output);
	throw error;
} finally {
	await browser?.close();
	server.kill();
}
