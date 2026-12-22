"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type RegisterRow = (element: HTMLElement, reveal: () => void) => () => void;
type TranscriptRenderContextValue = { register: RegisterRow; forceRender: boolean };
const TranscriptRenderContext = createContext<TranscriptRenderContextValue | null>(null);

/** One observer serves every older transcript row. Rows stay mounted after
 * first reveal, so scrolling back never blanks content or loses reading state. */
export function TranscriptRenderWindow({ getRoot, forceRender, children }: {
	getRoot: () => HTMLElement | null;
	forceRender: boolean;
	children: ReactNode;
}) {
	const observerRef = useRef<IntersectionObserver | null>(null);
	const observerRootRef = useRef<HTMLElement | null>(null);
	const revealsRef = useRef(new Map<Element, () => void>());
	const register = useCallback<RegisterRow>((element, reveal) => {
		const root = getRoot();
		if (!root || typeof window.IntersectionObserver !== "function") {
			reveal();
			return () => {};
		}
		if (!observerRef.current || observerRootRef.current !== root) {
			observerRef.current?.disconnect();
			revealsRef.current.clear();
			observerRootRef.current = root;
			observerRef.current = new window.IntersectionObserver(entries => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const show = revealsRef.current.get(entry.target);
					if (!show) continue;
					revealsRef.current.delete(entry.target);
					observerRef.current?.unobserve(entry.target);
					show();
				}
			}, { root, rootMargin: "1200px 0px" });
		}
		revealsRef.current.set(element, reveal);
		observerRef.current.observe(element);
		return () => {
			revealsRef.current.delete(element);
			observerRef.current?.unobserve(element);
		};
	}, [getRoot]);
	const contextValue = useMemo(() => ({ register, forceRender }), [forceRender, register]);

	useEffect(() => () => {
		observerRef.current?.disconnect();
		observerRef.current = null;
		observerRootRef.current = null;
		revealsRef.current.clear();
	}, []);

	return <TranscriptRenderContext.Provider value={contextValue}>{children}</TranscriptRenderContext.Provider>;
}

export function DeferredTranscriptRow({ defer, anchorId, estimatedHeight, accessibleText, render }: {
	defer: boolean;
	anchorId?: string;
	estimatedHeight: number;
	accessibleText?: string;
	render: (isRendered: boolean) => ReactNode;
}) {
	const context = useContext(TranscriptRenderContext);
	const [element, setElement] = useState<HTMLDivElement | null>(null);
	const [mounted, setMounted] = useState(!defer);
	const forceRender = context?.forceRender ?? false;
	useEffect(() => {
		if (!defer) { setMounted(true); return; }
		if (forceRender) return;
		if (!context || !element) { if (!context) setMounted(true); return; }
		return context.register(element, () => setMounted(true));
	}, [context, defer, element, forceRender]);

	const isRendered = !defer || mounted || forceRender || !context;
	const reservedHeight = Math.max(72, Math.min(2400, Math.round(estimatedHeight)));
	return (
		<div
			ref={setElement}
			id={anchorId}
			data-older-transcript-row={defer ? "" : undefined}
			data-transcript-row-state={defer && !isRendered ? "deferred" : "rendered"}
			role={!isRendered ? "article" : undefined}
			aria-label={!isRendered ? accessibleText || "更早的会话消息，滚动到这里查看" : undefined}
			data-session-find-exclude={!isRendered ? "" : undefined}
			className="w-full min-w-0"
			style={!isRendered ? { minHeight: reservedHeight, containIntrinsicBlockSize: "auto " + reservedHeight + "px" } : undefined}
		>
			{isRendered ? render(true) : <div aria-hidden="true" className="h-12 w-full animate-pulse rounded-md bg-muted/10" style={{ height: reservedHeight }} />}
		</div>
	);
}
