import type { OutputChannel } from 'vscode';

/** Workspace paths with running or pending sorts and their shared log. */
export type SortState = {
	/** Workspaces currently being sorted. */
	running: Set<string>;

	/** Workspaces needing one follow-up sort. */
	queued: Set<string>;

	/** Destination for sort timings and errors. */
	output: OutputChannel;
};
