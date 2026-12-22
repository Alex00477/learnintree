import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { createFauxCore } from "@earendil-works/pi-ai";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lh-speed-mode-"));
process.env.LH_DATA_DIR = directory;
const { chatStore } = await import("../src/store/chats.ts");
const { createProberAgent, createTeacherAgent, composeInstructions, composeSpeedInstructions } = await import("../src/agent/teacher-agent.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { derivePlanStatuses, derivePlanStatusesLh } = await import("../src/core/contracts/plan.ts");
const { phaseAt3, phaseAt3Lh, teachStepIndex } = await import("../src/core/phases.ts");
const { parseAgentSettingsBody } = await import("../src/server/settings-body.ts");
const { sanitizeUserSettings } = await import("../src/core/settings.ts");
const { resolveSettings } = await import("../src/core/settings-resolution.ts");
const { SVG_DIAGRAM_PROMPT, MERMAID_DIAGRAM_PROMPT } = await import("../src/core/diagram-guidance.ts");
after(() => fs.rmSync(directory, { recursive: true, force: true }));

function engine() { const faux = createFauxCore({}); return { model: faux.getModel(), streamFn: faux.streamSimple }; }
function setup() {
	const record = chatStore.createChat("速学", "speed");
	const context = { chatId: record.id, chatStore, jobStore, spawn() {} };
	return { record, context };
}

describe("speed mode", () => {
	it("persists a third kind and inherits it only on explanation branches", () => {
		const { record } = setup();
		assert.equal(chatStore.getChat(record.id)?.kind, "speed");
		assert.equal(chatStore.listChats().find(chat => chat.id === record.id)?.kind, "speed");
		assert.equal(chatStore.createBranch(record.id, { kind: "explanation" }).kind, "speed");
		assert.equal(chatStore.createBranch(record.id, { kind: "practice" }).kind, "practice");
	});

	it("keeps the prober, builds a concise teacher and limits new diagram guidance to speed", () => {
		const { context } = setup();
		const speed = createTeacherAgent(context, { engine: engine(), speedMode: true });
		const normal = createTeacherAgent(context, { engine: engine() });
		const prober = createProberAgent({ ...context, deliver() {} }, { engine: engine(), speedMode: true });
		const names = speed.state.tools.map(tool => tool.name);
		assert.ok(names.includes("plan_init") && names.includes("plan_step") && names.includes("ask_user_question"));
		assert.ok(!names.includes("quiz") && !names.includes("explain"));
		assert.ok(prober.state.tools.some(tool => tool.name === "probe_group"));
		assert.ok(normal.state.tools.some(tool => tool.name === "quiz"));
		assert.ok(!normal.state.tools.some(tool => tool.name === "plan_step"));
		assert.ok(speed.state.systemPrompt.includes(SVG_DIAGRAM_PROMPT));
		assert.ok(!normal.state.systemPrompt.includes(SVG_DIAGRAM_PROMPT));
		assert.ok(!prober.state.systemPrompt.includes(SVG_DIAGRAM_PROMPT));
		const concise = composeSpeedInstructions();
		assert.ok(concise.length < composeInstructions("teacher").length * 0.6);
		assert.doesNotMatch(concise, /\bquiz\b|\bcheck\b|\bpredict\b|取消.*题/i);
		assert.match(concise, /ask_user_question/);
		assert.match(concise, /plan_step/);
		assert.match(concise, /平衡/);
		const alternate = createTeacherAgent(context, { engine: engine(), speedMode: true, diagramGuidance: { style: "mermaid" } });
		assert.ok(alternate.state.systemPrompt.includes(MERMAID_DIAGRAM_PROMPT));
		assert.ok(!alternate.state.systemPrompt.includes(SVG_DIAGRAM_PROMPT));
	});

	it("uses Mermaid plans and a non-blocking position marker with live node validation", async () => {
		const { context } = setup();
		const teacher = createTeacherAgent(context, { engine: engine(), speedMode: true });
		const init = teacher.state.tools.find(tool => tool.name === "plan_init")!;
		const step = teacher.state.tools.find(tool => tool.name === "plan_step")!;
		const result = await init.execute("map", { mermaid: "graph TD\n  first[基础] --> second[应用]" });
		assert.ok(!result.isError);
		assert.doesNotMatch(JSON.stringify(result.content), /quiz|explain call/);
		assert.equal(((await step.execute("bad", { nodeId: "absent" })).details as { ok: boolean }).ok, false);
		const moved = await step.execute("start", { nodeId: "first" });
		assert.ok(!moved.isError);
		assert.ok(!(moved as { terminate?: boolean }).terminate);
		const tree = chatStore.getChat(context.chatId)!.tree!;
		const parts = [{ type: "tool-plan_step", input: { nodeId: "first" } }, { type: "tool-plan_step", input: { nodeId: "second" } }];
		const statuses = derivePlanStatuses(tree, [{ parts }]);
		assert.equal(statuses.current, "second");
		assert.ok(statuses.visited.has("first"));
		const native = parts.map((part, index) => ({ id: "step" + index, role: "assistant", content: [{ type: "toolCall", id: "call" + index, name: "plan_step", arguments: part.input }] })) as unknown as Parameters<typeof derivePlanStatusesLh>[1];
		assert.deepEqual(derivePlanStatusesLh(tree, native), statuses);
		const probe = [
			{ id: "probe-call-message", role: "assistant", content: [{ type: "toolCall", id: "probe-call", name: "probe_done", arguments: {} }] },
			{ id: "probe-result-message", role: "toolResult", toolCallId: "probe-call", toolName: "probe_done", details: { ok: true }, content: [] },
		] as unknown as Parameters<typeof phaseAt3Lh>[0];
		assert.equal(phaseAt3Lh([...probe, ...native]), "teach");
		assert.equal(phaseAt3([{ parts: [{ type: "tool-probe_done", state: "output-available", output: { ok: true } }] }, { parts }]), "teach");
		assert.equal(teachStepIndex([{ type: "step-start" }, { type: "text" }, { type: "step-start" }, ...parts]), 2);
	});

	it("validates, persists and resolves both editable drawing presets", () => {
		const guidance = { style: "svg" as const, svgPrompt: "自定义 SVG", mermaidPrompt: "保存的旧设定" };
		const parsed = parseAgentSettingsBody({ diagramGuidance: guidance });
		assert.ok(parsed.ok);
		assert.deepEqual(parsed.settings.diagramGuidance, guidance);
		const sanitized = sanitizeUserSettings({ agent: parsed.settings })!;
		assert.deepEqual(resolveSettings(sanitized).agent.diagramGuidance, guidance);
		assert.equal(parseAgentSettingsBody({ diagramGuidance: { style: "bad" } }).ok, false);
		assert.equal(parseAgentSettingsBody({ diagramGuidance: { svgPrompt: 42 } }).ok, false);
	});
});
