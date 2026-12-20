import type { Uri, WorkspaceFolder } from 'vscode';

/** Watcher scope and handlers captured by the VS Code test double. */
export type TestWatcherRegistration = {
	/** Workspace root for this watcher. */
	baseFolder: WorkspaceFolder;

	/** Glob passed to the watcher. */
	pattern: string;

	/** Handler registered for modifications. */
	changeListener: ((uri: Uri) => void) | undefined;

	/** Handler registered for new entries. */
	createListener: ((uri: Uri) => void) | undefined;

	/** Handler registered for deletions. */
	deleteListener: ((uri: Uri) => void) | undefined;
};
