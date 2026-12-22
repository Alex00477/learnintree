import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const root = path.resolve(import.meta.dirname, "..");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "lh-speed-ui-"));
const chrome = process.env.CHROME_PATH ?? [
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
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
let page;
let stage = "starting";
const errors = [];
try {
	const base = "http://127.0.0.1:" + port;
	for (let tries = 0; ; tries++) {
		try { const response = await fetch(base + "/api/settings"); if (response.ok) break; } catch { /* Starting. */ }
		assert.ok(tries < 150 && server.exitCode === null, output);
		await new Promise(resolve => setTimeout(resolve, 200));
	}
	browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
	page = await browser.newPage();
	await page.setViewport({ width: 1440, height: 1000 });
	page.on("pageerror", error => errors.push(error.message));
	await page.goto(base + "/", { waitUntil: "networkidle2" });
	stage = "opening speed mode";
	await page.waitForSelector("[data-testid=new-session-speed]");
	await page.click("[data-testid=new-session-speed]");
	await page.waitForFunction(() => location.search === "?mode=speed" && document.body.textContent.includes("新建速学会话"));
	assert.ok(await page.$("[data-testid=kind-filter-speed]"));
	await page.screenshot({ path: path.join(data, "speed-entry.png"), fullPage: true });
	for (const [query, title] of [["practice", "新建练习会话"], ["teach", "新建学习会话"]]) {
		await page.goto(base + "/chat/new?mode=" + query);
		await page.waitForFunction(text => document.body.textContent.includes(text), {}, title);
	}
	stage = "opening settings";
	const settingsButton = await page.$("[data-testid=settings-entry]");
	assert.ok(settingsButton, "Settings button should exist");
	await settingsButton.click();
	await new Promise(resolve => setTimeout(resolve, 500));
	await page.waitForSelector("[data-testid=settings-dialog]");
	// Settings is a dialog opened from the sidebar.
	const tab = await page.evaluateHandle(() => [...document.querySelectorAll("nav button")].find(button => /Agent|代理|智能体/.test(button.textContent)));
	assert.ok(await tab.asElement(), "Agent navigation should exist");
	await tab.asElement().click();
	await page.waitForSelector("[data-testid=speed-diagram-style-svg]");
	assert.equal(await page.$eval("[data-testid=speed-diagram-style-svg]", element => element.getAttribute("aria-checked")), "true");
	await page.click("[data-testid=speed-diagram-style-mermaid]");
	await page.waitForFunction(() => document.querySelector("[data-testid=speed-diagram-style-mermaid]")?.getAttribute("aria-checked") === "true");
	await page.evaluate(() => [...document.querySelectorAll("[data-testid=speed-diagram-prompts] button")].find(button => button.textContent === "编辑当前提示词").click());
	await page.waitForSelector("#speed-diagram-prompt-editor");
	assert.match(await page.$eval("#speed-diagram-prompt-editor", element => element.value), /flowchart LR/);
	await page.$eval("#speed-diagram-prompt-editor", element => {
		const value = element.value + "\nfixture legacy";
		Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(element, value);
		element.dispatchEvent(new Event("input", { bubbles: true }));
	});
	await page.evaluate(() => [...document.querySelectorAll("[data-testid=speed-diagram-prompts] button")].find(button => button.textContent === "保存提示词").click());
	await page.waitForFunction(() => !document.querySelector("#speed-diagram-prompt-editor"));
	await page.click("[data-testid=speed-diagram-style-svg]");
	await page.waitForFunction(() => document.querySelector("[data-testid=speed-diagram-style-svg]")?.getAttribute("aria-checked") === "true");
	await page.evaluate(() => [...document.querySelectorAll("[data-testid=speed-diagram-prompts] button")].find(button => button.textContent === "编辑当前提示词").click());
	assert.match(await page.$eval("#speed-diagram-prompt-editor", element => element.value), /以SVG代码的形式画图/);
	await page.screenshot({ path: path.join(data, "speed-diagram-settings.png"), fullPage: true });
	const saved = await (await fetch(base + "/api/settings")).json();
	assert.equal(saved.settings.agent.diagramGuidance.style, "svg");
	assert.match(saved.settings.agent.diagramGuidance.mermaidPrompt, /fixture legacy/);
	assert.ok(!saved.settings.agent.diagramGuidance.svgPrompt);
	const prompts = await (await fetch(base + "/api/settings/prompts")).json();
	assert.ok(prompts.speed.length > 0 && prompts.speed.every(segment => !segment.path.startsWith("teacher/")));
	const createdResponse = await fetch(base + "/api/chats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "速学浏览器验证", kind: "speed" }) });
	assert.equal(createdResponse.status, 200);
	const created = await createdResponse.json();
	assert.equal(JSON.parse(fs.readFileSync(path.join(data, "chats", created.id + ".json"), "utf8")).kind, "speed");
	assert.deepEqual(errors, []);
	console.log(JSON.stringify({ ok: true, evidence: data, checks: "three mode entries, filter, independent editable presets, saved settings, speed-only prompt membership" }));
} catch (error) {
	console.error(output);
	throw error;
} finally {
	await browser?.close();
	server.kill();
}
