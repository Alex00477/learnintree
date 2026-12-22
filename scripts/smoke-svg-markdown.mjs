import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

const root = path.resolve(import.meta.dirname, "..");
const chrome = process.env.CHROME_PATH ?? [
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/usr/bin/google-chrome", "/usr/bin/chromium",
].find(file => fs.existsSync(file));
assert.ok(chrome, "Set CHROME_PATH to a local browser executable.");
const bundle = await build({
	absWorkingDir: root, bundle: true, write: false, format: "esm", platform: "browser", jsx: "automatic",
	stdin: { resolveDir: root, loader: "tsx", contents: [
		'import React from "react"; import {createRoot} from "react-dom/client";',
		'import {SvgMarkdownFence} from "./components/svg-markdown.tsx";',
		'import {sanitizeSvg} from "./plugins/rich-code-blocks/src/svg.ts";',
		'import {normalizeSvgMarkdown} from "./src/core/svg-markdown.ts";',
		'globalThis.React=React; window.sanitizeSvg=sanitizeSvg; window.normalizeSvgMarkdown=normalizeSvgMarkdown;',
		'const root=createRoot(document.getElementById("root")); window.render=(source,incomplete=false)=>root.render(<SvgMarkdownFence source={source} incomplete={incomplete}/>);',
	].join("\n") },
});
const server = http.createServer((req, res) => {
	if (req.url === "/app.js") { res.setHeader("content-type", "text/javascript"); res.end(bundle.outputFiles[0].text); }
	else { res.setHeader("content-type", "text/html; charset=utf-8"); res.end('<!doctype html><meta charset="utf-8"><style>body{font:16px system-ui;max-width:600px;margin:32px}img{max-width:100%;height:auto}</style><div id="root"></div><script type="module" src="/app.js"></script>'); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
	browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox", "--disable-gpu"] });
	const page = await browser.newPage();
	const requests = [];
	page.on("request", request => { if (request.url().startsWith("https://")) requests.push(request.url()); });
	await page.goto("http://127.0.0.1:" + server.address().port);
	await page.waitForFunction(() => typeof window.render === "function");
	const svg = '<svg viewBox="0 0 400 160"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#64748b"/></marker></defs><rect width="400" height="160" fill="white"/><g font-family="sans-serif" font-size="20" text-anchor="middle"><rect x="20" y="50" width="140" height="60" rx="8" fill="#eef2f6" stroke="#64748b"/><rect x="240" y="50" width="140" height="60" rx="8" fill="#edf4ef" stroke="#708774"/><text x="90" y="86">基础</text><text x="310" y="86">应用</text><path d="M160 80H230" stroke="#64748b" marker-end="url(#arrow)"/></g></svg>';
	await page.evaluate(source => window.render(source), svg);
	await page.waitForFunction(() => { const image = document.querySelector("img"); return image?.complete && image.naturalWidth > 0; });
	const facts = await page.evaluate(() => {
		const image = document.querySelector("img");
		const source = decodeURIComponent(image.src.split(",").slice(1).join(","));
		return { width: image.naturalWidth, height: image.naturalHeight, source };
	});
	assert.equal(facts.width, 400);
	assert.equal(facts.height, 160);
	assert.match(facts.source, /基础/);
	assert.match(facts.source, /marker-end="url\(#rich-code-blocks-/);
	const stripped = await page.evaluate(() => {
		const malicious = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="alert(1)"><script>alert(1)</script><foreignObject><iframe src="https://invalid.test"/></foreignObject><image href="https://invalid.test"/><style>text{fill:red}</style><rect width="50" height="50" style="fill: url(https://invalid.test);stroke:blue" onclick="alert(1)"/></svg>';
		return new XMLSerializer().serializeToString(window.sanitizeSvg(malicious, "fixture"));
	});
	assert.doesNotMatch(stripped, /script|foreignObject|iframe|https:|onload|onclick|<style|<image/);
	assert.deepEqual(requests, []);
	const evidence = fs.mkdtempSync(path.join(os.tmpdir(), "lh-speed-svg-"));
	await page.screenshot({ path: path.join(evidence, "svg-render.png"), fullPage: true });
	await page.evaluate(() => window.render("<svg>"));
	await page.waitForSelector("[data-testid=md-svg-error]");
	await page.evaluate(() => window.render("<svg>", true));
	await page.waitForSelector("[data-testid=md-svg-loading]");
	assert.equal(await page.$("img"), null);
	console.log(JSON.stringify({ ok: true, width: facts.width, height: facts.height, externalRequests: requests.length, evidence }));
} finally {
	await browser?.close();
	await new Promise(resolve => server.close(resolve));
}
