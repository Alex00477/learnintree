"use client";

import { useEffect, useState } from "react";
import { sanitizeSvg } from "@/plugins/rich-code-blocks/src/svg";
import { svgImageSource } from "@/lib/svg-image-source";

/** Both raw SVG and svg fences display as sanitized, isolated images. */
export function SvgMarkdownFence({ source, incomplete = false }: { source: string; incomplete?: boolean }) {
	const [result, setResult] = useState<{ source: string; svg?: string }>();
	useEffect(() => {
		if (incomplete) return;
		try {
			const safe = sanitizeSvg(svgImageSource(source), "图示");
			setResult({ source, svg: new XMLSerializer().serializeToString(safe) });
		} catch { setResult({ source }); }
	}, [source, incomplete]);
	if (incomplete || result?.source !== source) return <p data-testid="md-svg-loading" role="status" className="my-3 text-xs text-muted-foreground">正在绘制图示…</p>;
	if (!result.svg) return <details data-testid="md-svg-error" className="my-3 rounded-md border border-border p-3 text-xs text-muted-foreground"><summary>SVG 图示无法渲染，查看源码</summary><pre className="mt-2 overflow-auto whitespace-pre-wrap">{source}</pre></details>;
	return <div data-testid="md-svg" className="my-4 flex max-w-full justify-center overflow-hidden">
		{/* In-memory image document; no remote fetch or Next image optimization. */}
		{/* eslint-disable-next-line @next/next/no-img-element */}
		<img alt="图示" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(result.svg)} className="h-auto max-w-full" draggable={false} />
	</div>;
}
