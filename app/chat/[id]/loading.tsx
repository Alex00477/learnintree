export default function ChatLoading() {
	return (
		<div aria-label="正在打开会话" className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden px-5 py-6">
			<div className="h-7 w-52 animate-pulse rounded-md bg-muted" />
			<div className="mt-auto flex max-w-3xl flex-col gap-3">
				<div className="h-4 w-full animate-pulse rounded bg-muted/70" />
				<div className="h-4 w-5/6 animate-pulse rounded bg-muted/70" />
				<div className="h-4 w-2/3 animate-pulse rounded bg-muted/70" />
			</div>
		</div>
	);
}
