"use client";

import { NewSession } from "@/components/new-session";

export function Home({ initialConfigured }: { initialConfigured: boolean }) {
	return <NewSession initialConfigured={initialConfigured} />;
}
