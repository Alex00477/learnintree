import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DeferredTranscriptRow, TranscriptRenderWindow } from "../components/transcript-render-window.tsx";

describe("deferred transcript rows", () => {
	it("keeps a stable jump target and accessible summary before mounting old content", () => {
		const html = renderToStaticMarkup(
			<TranscriptRenderWindow getRoot={() => null} forceRender={false}>
				<DeferredTranscriptRow defer anchorId="message-old" estimatedHeight={360} accessibleText="你：旧消息内容" render={() => <p>完整旧消息内容</p>} />
			</TranscriptRenderWindow>,
		);
		assert.match(html, /id="message-old"/);
		assert.match(html, /data-transcript-row-state="deferred"/);
		assert.match(html, /aria-label="你：旧消息内容"/);
		assert.doesNotMatch(html, /完整旧消息内容/);
	});

	it("renders all rows synchronously while full-transcript find is open", () => {
		const html = renderToStaticMarkup(
			<TranscriptRenderWindow getRoot={() => null} forceRender>
				<DeferredTranscriptRow defer anchorId="message-old" estimatedHeight={360} render={() => <p>完整旧消息内容</p>} />
			</TranscriptRenderWindow>,
		);
		assert.match(html, /data-transcript-row-state="rendered"/);
		assert.match(html, /完整旧消息内容/);
	});
});
