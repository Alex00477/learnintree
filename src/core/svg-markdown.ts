import { fromMarkdown } from "mdast-util-from-markdown";

/** Normalize raw SVG to an app-owned fence before Streamdown parses HTML.
 * Markdown parsing keeps code examples and escaped tags literal. SVG is later
 * sanitized and displayed as an isolated image outside the app's CSS/IDs. */
export function normalizeSvgMarkdown(source: string): string {
	if (!/<svg[\s>]/i.test(source)) return source;
	const starts: number[] = [];
	function visit(node: { type: string; value?: string; position?: { start: { offset?: number } }; children?: unknown[] }) {
		if (node.type === "html" && node.position?.start.offset !== undefined) {
			const pattern = /<svg(?=[\s>])/gi;
			for (const match of (node.value ?? "").matchAll(pattern)) starts.push(node.position.start.offset + match.index!);
		}
		for (const child of node.children ?? []) visit(child as Parameters<typeof visit>[0]);
	}
	visit(fromMarkdown(source));
	let end = 0, output = "";
	for (const start of starts.sort((a, b) => a - b)) {
		if (start < end) continue;
		// Ignore closing tags inside quoted attributes, comments and CDATA.
		const tags = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<\/?[a-zA-Z](?:[^<>"']|"[^"]*"|'[^']*')*>/g;
		tags.lastIndex = start;
		let depth = 0, finish = -1;
		for (let token; (token = tags.exec(source));) {
			if (/^<svg(?=[\s/>])/i.test(token[0])) {
				depth++;
				if (/\/\s*>$/.test(token[0])) depth--;
			} else if (/^<\/svg\s*>$/i.test(token[0])) depth--;
			if (depth === 0) { finish = tags.lastIndex; break; }
		}
		const svg = source.slice(start, finish < 0 ? source.length : finish);
		const fence = "`".repeat(Math.max(3, ...Array.from(svg.matchAll(/`+/g), match => match[0].length + 1)));
		output += source.slice(end, start) + "\n\n" + fence + "svg\n" + svg;
		if (finish >= 0) output += "\n" + fence + "\n\n";
		end = finish < 0 ? source.length : finish;
	}
	return end ? output + source.slice(end) : source;
}
