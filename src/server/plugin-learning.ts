import type { PluginLearningData } from "../core/plugins.ts";
import type { ChatStore } from "../core/ports.ts";

export interface PluginLearningDeps {
	directory: string;
	chatStore: ChatStore;
	isBusy(id: string): boolean;
	isCompacting(id: string): boolean;
}

/** Read-only transcript access for extensions. The retired knowledge graph is
 * deliberately absent from this capability surface. */
export function createPluginLearningData(deps: PluginLearningDeps): PluginLearningData {
	return {
		directory: deps.directory,
		listSessions: () => deps.chatStore.listChats().map((s) => ({ ...s, busy: deps.isBusy(s.id), compacting: deps.isCompacting(s.id) })),
		getSession: (id) => {
			if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid learning session id");
			return deps.chatStore.getChat(id);
		},
	};
}
