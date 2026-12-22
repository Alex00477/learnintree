import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReplyAnnotations } from "../components/reply-annotations.tsx";

describe("reply annotation entry without adaptive-review", () => {
	it("shows both personal-note actions while the saved values load", () => {
		const html = renderToStaticMarkup(<ReplyAnnotations sessionId="session" messageId="reply" ready={false} onSaved={() => {}} />);
		assert.match(html, /写总结/);
		assert.match(html, /记疑惑点/);
		assert.match(html, /正在读取批注/);
		assert.match(html, /disabled/);
	});
});
