import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { BranchCreateDialog } from "../components/branch-create-dialog.tsx";

it("branch creation asks the learner for a question anchored in the selected session context", () => {
	const html = renderToStaticMarkup(<InteractionLayersProvider>
		<BranchCreateDialog chatId="lesson" sourceMessageId="message-1" onClose={() => {}} onCreated={() => {}} />
	</InteractionLayersProvider>);
	assert.match(html, /从这里创建分支/);
	assert.match(html, /你的问题/);
	assert.match(html, /请结合刚才的推导解释/);
	assert.match(html, /追问与解释/);
	assert.match(html, /生成练习/);
});