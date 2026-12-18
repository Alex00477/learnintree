import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderWithInteractionLayers as renderToStaticMarkup } from "./interaction-layer-render.tsx";
import { parseHTML } from "linkedom";
import { ComposerActions } from "../components/composer-actions.tsx";
import { ZeroKeysPill } from "../components/setup-cta.tsx";
import { DraftShell } from "../components/new-session.tsx";

const modelSetup = <button data-testid="setup-cta">Set up your models</button>;
const keySetup = <ZeroKeysPill inline onOpen={() => {}} />;
function documentFor(node: React.ReactNode) {
	return parseHTML(`<html><body>${renderToStaticMarkup(node)}</body></html>`).document;
}

describe("composer action row", () => {
	it("renders nothing when no setup action exists", () => {
		assert.equal(renderToStaticMarkup(<ComposerActions />), "");
	});

	for (const [label, setup] of [["provider key", keySetup], ["models", modelSetup]] as const) {
		it(`${label}: setup stays centered above the composer`, () => {
			const document = documentFor(<ComposerActions setup={setup} />);
			const row = document.querySelector('[data-testid="composer-actions"]')!;
			assert.ok(row.classList.contains("justify-center"));
			assert.equal(row.children.length, 1);
			assert.equal(row.firstElementChild!.tagName, "BUTTON", "setup must not reserve a nested full-width row");
		});
	}

	it("the practice draft keeps its own topic prompt and setup action", () => {
		const document = documentFor(<DraftShell busy={false} text="" onChange={() => {}} onSend={() => {}} mode="practice" setupCta={modelSetup} />);
		assert.equal(document.querySelector<HTMLTextAreaElement>('[data-testid="composer"] textarea')?.getAttribute("placeholder"), "What do you want to practice?");
		assert.equal(document.querySelectorAll('[data-testid="composer-actions"]').length, 1);
		assert.ok(document.querySelector('[data-testid="composer-actions"]')?.querySelector('[data-testid="setup-cta"]'));
		assert.equal(document.querySelector('[data-testid="practice-props-chip"]'), null);
	});

	it("existing chat callers retain the standalone provider-key pill wrapper", () => {
		const document = documentFor(<ZeroKeysPill onOpen={() => {}} />);
		const wrapper = document.body.firstElementChild!;
		assert.equal(wrapper.tagName, "DIV");
		assert.ok(wrapper.classList.contains("justify-center"));
		assert.ok(wrapper.classList.contains("mb-2"));
	});
});
