"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { PanelRightClose, Puzzle, Search, X } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";
import { useInteractionLayers } from "@/components/interaction-layers";
import type { CatalogOperation, FrontendPlugin } from "@/components/plugin-manager";
import { usePlugins } from "@/components/plugins";
import { CatalogReadmeMarkdown } from "@/components/passive-markdown";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { COMMUNITY_CREDIT_URL, COMMUNITY_SECURITY_URL, communityListingReport, communityReadmeBase, communityReadmeImagePath, communitySource, type CommunityOffer, type CommunityReadme } from "@/src/core";
import { PluginEnableControls } from "./plugin-enable-controls";

export const pluginLinkClass = "underline underline-offset-2 hover:text-foreground";
const date = (timestamp: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(timestamp));
const scrollPadding = { paddingRight: "max(0px, calc(1.25rem - var(--lh-scrollbar-width, 0px)))" };

// Classic scrollbars consume layout width; overlay scrollbars consume none.
// Keep both inside the existing right padding, without narrowing the cards
// or shifting the content when a filter adds/removes the scrollbar.
function useScrollbarPadding<T extends HTMLElement>() {
	const ref = useRef<T | null>(null);
	const attach = useCallback((element: T | null) => {
		ref.current = element;
		if (!element || typeof ResizeObserver === "undefined") return;
		const measure = () => {
			// Neither catalog scroller has a horizontal border.
			const width = Math.max(0, element.offsetWidth - element.clientWidth);
			const value = `${width}px`;
			if (element.style.getPropertyValue("--lh-scrollbar-width") !== value) element.style.setProperty("--lh-scrollbar-width", value);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => { observer.disconnect(); ref.current = null; };
	}, []);
	return [attach, ref] as const;
}
export function CatalogOperationStatus({ operation }: { operation?: CatalogOperation }) {
	return operation && operation.phase !== "success" && <p role={operation.phase === "error" ? "alert" : "status"} className={operation.phase === "error" ? "font-prose text-sm text-destructive" : "font-prose text-sm text-muted-foreground"}>{operation.message}</p>;
}

export function CommunityPluginBrowser({ onClose, onInstall, onUninstall, onOpenSettings, operation }: { onClose: () => void; onInstall: (offer: CommunityOffer) => void; onUninstall: (plugin: FrontendPlugin) => void; onOpenSettings: (id: string) => void; operation?: CatalogOperation }) {
	const { snapshot } = usePlugins();
	const [catalog, setCatalog] = useState<{ offers: CommunityOffer[]; completed?: CatalogOperation; revision: string } | null>(null);
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [attempt, retry] = useState(0);
	const title = useId();
	const detailId = useId();
	const searchRef = useRef<HTMLInputElement>(null);
	const selectedCardRef = useRef<HTMLButtonElement>(null);
	const [listRef] = useScrollbarPadding<HTMLDivElement>();
	const [detailScrollRef, detailRef] = useScrollbarPadding<HTMLElement>();
	const interactions = useInteractionLayers();
	const completed = operation?.phase === "success" ? operation : undefined;
	// Enable/disable is now reachable in Browse itself. Refresh the server's
	// offer decisions when local package eligibility changes.
	const revision = JSON.stringify(snapshot.plugins.filter(plugin => plugin.info.origin === "community").map(({ info, busy }) => [info.id, info.revision, info.enabled, info.status, info.restartRequired, info.repository, busy]));
	useEffect(() => {
		const load = new AbortController();
		void fetch("/api/plugin-catalog", { signal: load.signal }).then(async response => {
			const body = await response.json();
			if (!response.ok) throw new Error(body.error || "社区插件目录请求失败。");
			if (!load.signal.aborted) { setProblem(null); setCatalog({ offers: body.offers, completed, revision }); }
		}).catch(error => { if (!load.signal.aborted) setProblem(error.message); });
		return () => load.abort();
	}, [attempt, completed, revision]);
	function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
		// The host suppresses native Tab. Cycle only inside this dialog, without
		// changing the app's shortcut policy or trapping other modal layers.
		if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey || !interactions.isElementEligible(event.currentTarget)) return;
		const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, a[href]")]
			.filter(element => (!element.hasAttribute("tabindex") || element.tabIndex >= 0) && !element.matches(":disabled") && interactions.isElementEligible(element));
		if (!stops.length) return;
		const index = stops.indexOf(document.activeElement as HTMLElement);
		const next = index < 0 ? (event.shiftKey ? stops.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length;
		event.preventDefault(); event.stopPropagation();
		stops[next]?.focus();
	}
	const match = query.trim().toLocaleLowerCase();
	const visible = catalog?.offers.filter(({ listing }) => [listing.name, listing.author, listing.description, listing.id].some(value => value.toLocaleLowerCase().includes(match)))
		.sort((a, b) => a.listing.name.localeCompare(b.listing.name) || a.listing.id.localeCompare(b.listing.id));
	const selected = catalog?.offers.find(offer => offer.listing.id === selectedId);
	const installed = selected && snapshot.plugins.find(plugin => plugin.info.origin === "community" && plugin.info.id === selected.listing.id);
	function back() {
		(selectedCardRef.current ?? searchRef.current)?.focus();
		setSelectedId(null);
	}
	return <HostDialog open aria-labelledby={title} onClose={() => { onClose(); return "closed"; }}
		backdropProps={{ className: "fixed inset-0 flex items-center justify-center bg-background/80" }}
		frame={<div data-testid="community-plugin-browser" onKeyDown={moveFocus} className="settings-dialog-pop relative mx-4 flex h-[768px] max-h-[85vh] w-[1280px] max-w-[95vw] flex-col overflow-hidden rounded-md border border-border bg-card shadow-xl md:flex-row" />}>
		<h2 id={title} className="sr-only">浏览社区插件</h2>
		<div className={cn("flex min-h-0 min-w-0 flex-col", selected ? "max-h-[40%] md:max-h-none md:w-1/4 md:shrink-0 md:border-r border-border" : "flex-1")}>
			<div className="flex h-14 shrink-0 items-center gap-5 border-b border-border px-5" data-testid="community-plugin-list-header">
				<div className="relative min-w-0 flex-1">
					<Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
					<input ref={searchRef} type="search" aria-label="搜索插件" placeholder="搜索插件…" spellCheck={false} value={query} onChange={event => setQuery(event.target.value)}
						className="h-8 w-full rounded-lg border border-border bg-background pr-2 pl-8 text-xs outline-none placeholder:text-muted-foreground focus:border-ring" />
				</div>
				{selected ? <Button type="button" variant="ghost" size="icon-xs" aria-label="返回插件目录" title="返回插件目录" className="size-7 shrink-0 rounded-sm text-muted-foreground hover:text-foreground" onClick={back}><PanelRightClose aria-hidden="true" className="size-4" /></Button> : <CloseBrowse onClose={onClose} />}
			</div>
			<div ref={listRef} style={scrollPadding} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4" data-testid="community-plugin-list">
				{problem && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{problem}</p><Button type="button" variant="outline" size="sm" onClick={() => { setProblem(null); setCatalog(null); retry(n => n + 1); }}>刷新</Button></div>}
				{!selected && <CatalogOperationStatus operation={operation} />}
				{!catalog && !problem && <p role="status" className="text-sm text-muted-foreground">正在加载社区插件…</p>}
				{visible?.length === 0 && <p role="status" className="text-sm text-muted-foreground">没有匹配的插件。</p>}
				<div className={cn("grid shrink-0 gap-3", !selected && "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4")}>
					{visible?.map(({ listing }) => {
						const active = selected?.listing.id === listing.id;
						return <button key={listing.id} type="button" ref={active ? selectedCardRef : undefined} aria-label={`Open ${listing.name}`} aria-current={active ? "true" : undefined} aria-controls={active ? detailId : undefined}
							className={cn("flex min-w-0 cursor-pointer flex-col gap-2 rounded-md border p-3 text-left text-sm transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring", active ? "border-ring bg-accent/50" : "border-border")}
							onClick={() => { setSelectedId(listing.id); if (detailRef.current) detailRef.current.scrollTop = 0; }}>
							<span className="flex gap-2"><Puzzle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span className="min-w-0"><span className="block break-words font-semibold">{listing.name}</span><span className="block break-words text-xs text-muted-foreground">{listing.author}</span></span></span>
							<span className="line-clamp-3 break-words font-prose text-muted-foreground">{listing.description}</span>
						</button>;
					})}
				</div>
				<p className="mt-auto shrink-0 text-xs text-muted-foreground" data-testid="community-plugin-credit">收录自 <a className={pluginLinkClass} href={COMMUNITY_CREDIT_URL} target="_blank" rel="noreferrer">RA!DEN 的精选列表</a>。感谢所有插件作者。</p>
			</div>
		</div>
		{selected && <section id={detailId} aria-label={`Details for ${selected.listing.name}`} data-testid="community-plugin-details" className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border md:border-t-0">
			<div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-5" data-testid="community-plugin-detail-header">
				<h3 className="min-w-0 truncate font-title text-2xl tracking-tight" title={selected.listing.name}>{selected.listing.name}</h3>
				<CloseBrowse onClose={onClose} />
			</div>
			<div ref={detailScrollRef} style={scrollPadding} className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-5" data-testid="community-plugin-detail-scroll">
				<PluginDetails offer={selected} plugin={installed} operation={operation} actionCurrent={catalog?.revision === revision && (catalog?.completed === completed || completed?.id !== selected.listing.id)} onInstall={onInstall} onUninstall={onUninstall} onOpenSettings={onOpenSettings} />
			</div>
		</section>}
	</HostDialog>;
}

function CloseBrowse({ onClose }: { onClose: () => void }) {
	return <Button type="button" size="icon-xs" variant="ghost" aria-label="关闭插件浏览" title="关闭" className="size-7 shrink-0 rounded-sm text-muted-foreground hover:text-foreground" onClick={onClose}><X aria-hidden="true" className="size-3.5" /></Button>;
}

function PluginDetails({ offer, plugin, operation, actionCurrent, onInstall, onUninstall, onOpenSettings }: { offer: CommunityOffer; plugin?: FrontendPlugin; operation?: CatalogOperation; actionCurrent: boolean; onInstall: (offer: CommunityOffer) => void; onUninstall: (plugin: FrontendPlugin) => void; onOpenSettings: (id: string) => void }) {
	const { listing, release, action, uninstallable } = offer;
	const { snapshot } = usePlugins();
	const source = communitySource(listing.repository);
	const busy = operation?.phase === "pending";
	return <>
		<header className="space-y-3 border-b border-border pb-4">
			<div className="space-y-1">
				<p className="break-words text-sm text-muted-foreground">{listing.author}</p>
				<p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">{release ? <><span>v{release.version}</span><time dateTime={release.publishedAt}>{date(release.publishedAt)}</time></> : "没有兼容的已打包版本"}</p>
			</div>
			<p className="break-words font-prose text-base text-muted-foreground">{listing.description}</p>
			<div className="flex flex-wrap items-center gap-3">
				{action && actionCurrent && <Button type="button" aria-label={`${action === "Update" ? "更新" : "安装"}${listing.name}`} disabled={busy || plugin?.busy} onClick={() => onInstall(offer)}>{busy && operation.id === listing.id ? `${action === "Update" ? "正在更新" : "正在安装"}…` : action === "Update" ? "更新" : "安装"}</Button>}
				{plugin?.info.repository === listing.repository && <Button type="button" variant="outline" aria-label={`卸载${listing.name}`}
					title={plugin.info.enabled ? "卸载前请先停用插件" : !uninstallable ? "无法通过插件目录卸载此版本" : "卸载插件程序并保留其数据"}
					disabled={!actionCurrent || !uninstallable || !snapshot.catalogUninstallableIds?.includes(listing.id) || busy || plugin.busy || plugin.info.enabled || plugin.info.status !== "disabled"}
					onClick={() => onUninstall(plugin)}>卸载</Button>}
				{plugin && <div className="flex flex-wrap items-center gap-2">
					<span className="font-prose text-sm text-muted-foreground">已安装{plugin.info.manifest ? ` v${plugin.info.manifest.version}` : ""}{plugin.info.repository !== listing.repository ? "（来源不是此插件目录）" : ""}</span>
					<span className="font-prose text-sm text-muted-foreground">{plugin.busy ? "正在保存…" : plugin.info.enabled ? "已启用" : "已停用"}</span>
					<PluginEnableControls plugin={plugin} onSettings={() => onOpenSettings(plugin.info.id)} />
				</div>}
			</div>
			<CatalogOperationStatus operation={operation} />
			{plugin?.error && <p role="alert" className="break-words font-prose text-sm text-destructive">{plugin.error}</p>}
			<div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
				<a className={pluginLinkClass} href={source} target="_blank" rel="noreferrer">源码</a>
				<a className={pluginLinkClass} href={`${source}/issues`} target="_blank" rel="noreferrer">插件反馈</a>
				<a className={pluginLinkClass} href={communityListingReport(listing)} target="_blank" rel="noreferrer">目录加载问题</a>
				<a className={pluginLinkClass} href={COMMUNITY_SECURITY_URL} target="_blank" rel="noreferrer">报告安全问题</a>
			</div>
		</header>
		{release && <PluginReadme key={`${listing.id}/${listing.repository}/${release.sha256}/${release.readme?.commit ?? "snapshot"}/${release.readme?.path ?? ""}`} id={listing.id} sha256={release.sha256} />}
	</>;
}

function PluginReadme({ id, sha256 }: { id: string; sha256: string }) {
	const [snapshot, setSnapshot] = useState<CommunityReadme | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [attempt, retry] = useState(0);
	useEffect(() => {
		const load = new AbortController();
		void fetch(`/api/plugin-catalog/${encodeURIComponent(id)}?sha256=${sha256}`, { signal: load.signal }).then(async response => {
			const body = await response.json();
			if (!response.ok) throw new Error(body.error || "无法加载插件 README。");
			if (!load.signal.aborted) setSnapshot(body);
		}).catch(error => { if (!load.signal.aborted) setProblem(error.message); });
		return () => load.abort();
	}, [id, sha256, attempt]);
	if (problem) return <div className="space-y-2"><p role="alert" className="text-sm text-muted-foreground">{problem}</p><Button variant="outline" size="sm" onClick={() => { setProblem(null); retry(n => n + 1); }}>重试 README</Button></div>;
	if (!snapshot) return <p role="status" className="text-sm text-muted-foreground">正在加载 README…</p>;
	if (snapshot.markdown === null) return <p className="text-sm text-muted-foreground">没有可用的 README 快照，请查看插件源码。</p>;
	const source = { commit: snapshot.commit, path: snapshot.path };
	const baseHref = communityReadmeBase(snapshot.repository, source);
	const pinnedGithub = snapshot.images !== undefined;
	return <div data-testid="community-plugin-readme" className="min-w-0 break-words space-y-4">
		<CatalogReadmeMarkdown markdown={snapshot.markdown} baseHref={baseHref} imageHref={value => {
			const path = communityReadmeImagePath(snapshot.repository, source, value);
			if (path && snapshot.images?.includes(path)) return `/api/plugin-catalog/${encodeURIComponent(id)}/image?${new URLSearchParams({ sha256, repository: snapshot.repository, commit: source.commit, readmePath: source.path, path })}`;
		}} />
		<p className="text-xs text-muted-foreground"><a className={pluginLinkClass} href={baseHref} target="_blank" rel="noreferrer">README 来源</a>{!pinnedGithub && <> · <a className={pluginLinkClass} href="https://raw.githubusercontent.com/Alex00477/learnintree/main/community-plugins/README-LICENSES.txt" target="_blank" rel="noreferrer">README 许可信息</a></>}</p>
	</div>;
}
