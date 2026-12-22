import { Type } from "typebox";
import { Value } from "typebox/value";

export const PROBE_UNDERSTANDING_STOPS = [0, 30, 50, 70, 90, 100] as const;
export type ProbeUnderstanding = (typeof PROBE_UNDERSTANDING_STOPS)[number];

/** One open-ended understanding check in a probe group. */
export interface ProbeGroupInput {
	questions: string[];
}

/** The learner's structured response to one question in the group. */
export interface ProbeGroupAnswer {
	index: number;
	understanding: ProbeUnderstanding;
	note?: string;
}

/** The durable answer record stored on the probe_group tool result. */
export interface ProbeGroupAnswerData {
	kind: "probe_group";
	answers: ProbeGroupAnswer[];
	answeredAt: string;
}

/** Client-only recovery state; null means the learner has not moved the slider. */
export interface ProbeGroupDraftAnswer {
	understanding: ProbeUnderstanding | null;
	note: string;
}

const probeGroupAnswerItemSchema = Type.Object({
	index: Type.Integer({ minimum: 1, maximum: 5 }),
	understanding: Type.Union(PROBE_UNDERSTANDING_STOPS.map(value => Type.Literal(value))),
	note: Type.Optional(Type.String()),
});

export const probeGroupAnswersSchema = Type.Array(probeGroupAnswerItemSchema, { minItems: 2, maxItems: 5 });

export const probeGroupInputSchema = Type.Object({
	questions: Type.Array(
		Type.String({ minLength: 1, description: "One concise open-ended question that reveals the learner's understanding." }),
		{ minItems: 2, maxItems: 5, description: "Two to five open-ended questions, shown together and answered together." },
	),
});

export const probeGroupAnswerSchema = Type.Object({
	kind: Type.Literal("probe_group"),
	answers: probeGroupAnswersSchema,
	answeredAt: Type.String(),
});

export function parseProbeGroupAnswerData(value: unknown): ProbeGroupAnswerData | undefined {
	return Value.Check(probeGroupAnswerSchema, value) ? value as ProbeGroupAnswerData : undefined;
}

export function parseProbeGroupAnswers(value: unknown): ProbeGroupAnswer[] | undefined {
	return Value.Check(probeGroupAnswersSchema, value) ? value as ProbeGroupAnswer[] : undefined;
}

export function validateProbeGroupAnswers(questions: readonly string[], answers: readonly ProbeGroupAnswer[]): string | null {
	if (answers.length !== questions.length || answers.some((answer, index) => answer.index !== index + 1)) {
		return "A probe-group answer must contain exactly one ordered response for every question.";
	}
	if (answers.some(answer => !(PROBE_UNDERSTANDING_STOPS as readonly number[]).includes(answer.understanding))) {
		return "Understanding must use one of the displayed slider values.";
	}
	return null;
}
