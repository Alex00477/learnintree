"use client";

import type { ReactNode } from "react";

/** Home and draft setup actions share one centered row above the composer. */
export function ComposerActions({ setup }: { setup?: ReactNode }) {
	if (!setup) return null;
	return (
		<div
			data-testid="composer-actions"
			className="pointer-events-auto mb-2 flex flex-wrap items-center justify-center gap-2"
		>
			{setup}
		</div>
	);
}
