import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { fromMarkdown } from "mdast-util-from-markdown";
import { normalizeSvgMarkdown } from "../src/core/svg-markdown.ts";
import { MessageResponse } from "../components/ai-elements/message.tsx";
import { PassiveMarkdown } from "../components/passive-markdown.tsx";

const svg = '<svg viewBox="0 0 240 80"><rect x="1" y="1" width="238" height="78" rx="8" fill="white"/><text x="120" y="45" text-anchor="middle">中文 / SVG</text></svg>';
function codes(source: string) {
	return fromMarkdown(normalizeSvgMarkdown(source)).children.filter(node => node.type === "code");
}
describe("raw and fenced SVG Markdown", () => {
	it("preserves prose around raw SVG, multiple diagrams and quoted closing-tag text", () => {
		const result = normalizeSvgMarkdown("引入。\n\n" + svg + "\n\n解释。\n\n" + svg + "\n\n结束。");
		assert.equal(codes(result).length, 2);
		assert.ok(result.includes("引入。") && result.includes("解释。") && result.includes("结束。"));
		const quoted = svg.replace("<rect ", '<!-- </svg> --><rect data-note="</svg>" ');
		assert.equal(codes(quoted)[0]?.value, quoted);
		assert.equal(codes("前文 " + svg + " 后文")[0]?.value, svg);
	});
	it("leaves code examples, escaped tags and existing fences unchanged", () => {
		for (const source of ["`" + svg + "`", "```html\n" + svg + "\n```", "```svg\n" + svg + "\n```", "\\<svg>literal\\</svg>"]) {
			assert.equal(normalizeSvgMarkdown(source), source);
		}
	});
	it("keeps unfinished raw SVG in an unfinished fence until its close arrives", () => {
		const partial = '<svg viewBox="0 0 200 100"><text>正在生成';
		const normalized = normalizeSvgMarkdown(partial);
		assert.equal((normalized.match(/```/g) ?? []).length, 1);
		assert.equal(codes(partial)[0]?.value, partial);
	});
	it("dispatches both forms through the builtin renderer and keeps remote documents passive", () => {
		for (const source of [svg, "```svg\n" + svg + "\n```"]) {
			const markup = renderToStaticMarkup(<MessageResponse mode="static">{source}</MessageResponse>);
			assert.match(markup, /md-svg-loading/);
			assert.doesNotMatch(markup, /data-testid="md-code"|<svg/);
		}
		const passive = renderToStaticMarkup(<PassiveMarkdown markdown={"```svg\n" + svg + "\n```"} />);
		assert.doesNotMatch(passive, /md-svg-loading/);
		assert.match(passive, /md-code/);
	});
});
