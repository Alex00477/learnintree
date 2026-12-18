"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePageSurfaceBoundary, useSurfaceChromeStyle } from "./plugin-surfaces";
import { Conversation, ConversationContent, ConversationEmptyState } from "@/components/ai-elements/conversation";
import { Composer } from "@/components/composer";
import { DictationBar, joinDictation, useDictation } from "@/components/dictation";
import { useFieldCycle } from "@/components/field-cycle";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";
import { SidebarToggle } from "@/components/sidebar";
import { SetupDialog } from "@/components/setup-dialog";
import { useModelSetup, selectedModelUnavailable, openModelPicker, ZeroKeysPill } from "@/components/setup-cta";
import { StatsBar } from "@/components/stats-bar";
import { ComposerActions } from "@/components/composer-actions";
import { OPENING_PROMPT_FAILURE } from "@/components/opening-prompt";
import { SessionStarter } from "@/components/start-session";

const DOCK = "mx-auto w-full max-w-[46rem] px-4";

export async function startDraftSession(
	text: string,
	fetchLike: typeof fetch,
	mode?: "practice",
	starter = new SessionStarter(),
	settingsIdentity?: string,
): Promise<string | null> {
	const title = text.trim();
	if (!title) return null;
	return starter.start(mode === "practice" ? { title, kind: "practice" } : { title }, fetchLike, settingsIdentity);
}

export function DraftShell({
	busy,
	text,
	onChange,
	onSend,
	startError = false,
	setupCta,
	mode = "teach",
}: {
	busy: boolean;
	text: string;
	onChange: (value: string) => void;
	onSend: () => void;
	startError?: boolean;
	mode?: "teach" | "practice";
	setupCta?: ReactNode;
}) {
	const controller = useOptionalInteractionLayers();
	const pathname = usePathname();
	const bodyRef = useRef<HTMLDivElement>(null);
	const surfaceTarget = usePageSurfaceBoundary({ active: pathname === "/" || pathname === "/chat/new", viewKey: pathname ?? "/", bodyRef });
	const chromeStyle = useSurfaceChromeStyle(surfaceTarget);
	const cycleComposer = useCallback((): readonly HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="composer"] [data-file-path-input]')), []);
	useFieldCycle(cycleComposer);
	const dictation = useDictation({ append: (value) => onChange(joinDictation(text, value)) });
	const composerInputRef = useRef<HTMLDivElement>(null);
	const dictationWasActiveRef = useRef(false);
	useEffect(() => {
		if (dictation.active) dictationWasActiveRef.current = true;
		else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			if (isInteractionScopeEligible(composerInputRef.current, controller)) composerInputRef.current?.focus();
		}
	}, [dictation.active, controller]);
	const send = () => {
		if (dictation.active) { void dictation.finish().then(onSend); return; }
		onSend();
	};
	return (
		<div className="relative flex h-dvh">
			<div className="lh-drag absolute inset-x-0 top-0 h-13" aria-hidden="true" />
			<div className="flex min-w-0 flex-1 flex-col">
				<div ref={bodyRef} className="relative flex min-h-0 flex-1">
					<div className="pointer-events-none sticky bottom-0 mt-auto w-full">
						<Conversation className="h-full min-w-0 flex-1" initial="instant">
							<ConversationContent className="min-h-full gap-0 p-0">
								<ConversationEmptyState
									title={mode === "practice" ? "New practice session" : "New session"}
									description={mode === "practice" ? "The practice coach will create exercises from the topic you describe." : "The teacher will open by probing what you already know."}
								/>
							</ConversationContent>
						</Conversation>
						<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
						<div className="bg-background pb-4">
							<div className={DOCK}>
								<ComposerActions setup={setupCta} />
								{startError && <p role="alert" className="pointer-events-auto mb-2 text-sm text-destructive">{OPENING_PROMPT_FAILURE}</p>}
								<div data-attachment-composer="" className="pointer-events-auto overflow-hidden rounded-2xl border bg-card shadow-lg">
									<Composer busy={busy} value={text} onChange={onChange} onSend={send} onStop={() => {}} canSend={text.trim().length > 0 || dictation.active}
										inputRef={composerInputRef} autoFocus onEscape={dictation.active ? dictation.cancel : undefined}
										placeholder={mode === "practice" ? "What do you want to practice?" : "What do you want to learn?"} />
								</div>
								<StatsBar dictationSlot={<DictationBar dictation={dictation} />} turns={[]} />
							</div>
						</div>
					</div>
				</div>
			</div>
			<header style={chromeStyle} className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 py-2">
				<div className="pointer-events-auto"><SidebarToggle /></div>
			</header>
		</div>
	);
}

export function NewSession({ initialConfigured, mode = "teach" }: { initialConfigured: boolean; mode?: "teach" | "practice" }) {
	const router = useRouter();
	const [text, setText] = useState("");
	const textRef = useRef("");
	const applyText = (value: string) => { textRef.current = value; setText(value); };
	const [busy, setBusy] = useState(false);
	const startingRef = useRef(false);
	const starterRef = useRef(new SessionStarter());
	const [startError, setStartError] = useState(false);
	const { catalog, configured, zeroKeys } = useModelSetup(initialConfigured);
	const [setupOpen, setSetupOpen] = useState(false);
	const send = useCallback(() => {
		const draft = textRef.current.trim();
		if (!draft || startingRef.current) return;
		if (!configured || zeroKeys) { setSetupOpen(true); return; }
		const strong = catalog?.slots.strong?.model;
		if (selectedModelUnavailable(catalog, strong ? `${strong.provider}:${strong.id}` : undefined)) { openModelPicker(); return; }
		startingRef.current = true;
		setBusy(true);
		setStartError(false);
		void startDraftSession(draft, fetch, mode === "practice" ? "practice" : undefined, starterRef.current, JSON.stringify(catalog?.slots.strong))
			.then((target) => { if (target) router.push(target); else { startingRef.current = false; setBusy(false); } })
			.catch(() => { startingRef.current = false; setBusy(false); setStartError(true); });
	}, [router, configured, zeroKeys, catalog, mode]);
	const setupCta = zeroKeys ? <ZeroKeysPill inline onOpen={() => setSetupOpen(true)} /> : !configured ? (
		<button type="button" data-testid="setup-cta" onClick={() => setSetupOpen(true)} className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent cursor-pointer">Set up your models</button>
	) : undefined;
	return <>
		<DraftShell busy={busy} startError={startError} text={text} onChange={applyText} onSend={send} mode={mode} setupCta={setupCta} />
		<SetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} onDone={() => setSetupOpen(false)} />
	</>;
}
