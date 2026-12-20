import { type ExtensionContext, type WorkspaceFolder, Uri, type OutputChannel, workspace, window, Disposable, ExtensionMode, RelativePattern } from 'vscode';
import WorkspaceSorter from './WorkspaceSorter.ts';
import { getIgnoredDirectories, getWorkspaceSegments } from './workspacePaths.ts';

type SortState = {
	running: Set<string>;
	queued: Set<string>;
	output: OutputChannel;
};

const getWatchedPath = (folder: WorkspaceFolder, uri: Uri) => {
	const segments = getWorkspaceSegments(folder, uri);
	if (!segments) {
		return undefined;
	}

	if (!segments.length) {
		return folder.uri;
	}

	const ignored = getIgnoredDirectories(folder);
	return segments.some((segment) => ignored.has(segment)) ? undefined : Uri.joinPath(folder.uri, ...segments);
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const sortWorkspace = async (outputChannel: OutputChannel, workspaceFolder: WorkspaceFolder) => {
	try {
		const workspaceSorter = new WorkspaceSorter(workspaceFolder);
		outputChannel.appendLine(`Sorting workspace ${workspaceFolder.name} on path: ${workspaceFolder.uri.fsPath}`);
		const startTime = Date.now();
		await workspaceSorter.sort();
		const endTime = Date.now();
		outputChannel.appendLine(`Workspace ${workspaceFolder.name} is sorted after ${endTime - startTime}ms.`);
	} catch (error) {
		outputChannel.appendLine(`sortWorkspace failed: ${errorMessage(error)}`);
	}
};

const triggerWorkspaceSort = async (state: SortState, folder: WorkspaceFolder) => {
	const key = folder.uri.fsPath;

	if (state.running.has(key)) {
		state.queued.add(key);
		return;
	}

	try {
		state.running.add(key);
		do {
			await sortWorkspace(state.output, folder);
		} while (state.queued.delete(key));
	} finally {
		state.running.delete(key);
	}
};

const watchConfiguration = (state: SortState) =>
	workspace.onDidChangeConfiguration((event) => {
		workspace.workspaceFolders?.forEach((folder) => {
			const ignored = event.affectsConfiguration('explorerSorter.ignoredDirectories', folder);
			const extraIgnored = event.affectsConfiguration('explorerSorter.extraIgnoredDirectories', folder);

			if (ignored || extraIgnored) {
				void triggerWorkspaceSort(state, folder);
			}
		});
	});

const handleChange = (state: SortState, folder: WorkspaceFolder, uri: Uri) => {
	const changedPath = getWatchedPath(folder, uri);
	if (!changedPath) {
		return;
	}

	try {
		if (WorkspaceSorter.isSelfTriggeredMtimeChange(changedPath)) {
			return;
		}

		WorkspaceSorter.enforcePreviousOrderOnMtimeChange(folder, changedPath);
	} catch (error) {
		state.output.appendLine(`Watcher failed for ${changedPath.fsPath}: ${errorMessage(error)}`);
	}

	void triggerWorkspaceSort(state, folder);
};

const watchWorkspace = (state: SortState, folder: WorkspaceFolder) => {
	const watcher = workspace.createFileSystemWatcher(new RelativePattern(folder, '**'));
	watcher.onDidChange((uri) => handleChange(state, folder, uri));
	watcher.onDidCreate((uri) => handleChange(state, folder, uri));
	watcher.onDidDelete((uri) => handleChange(state, folder, uri));
	return watcher;
};

/**
 * Start watching each workspace before its initial sort.
 * @param context VS Code extension lifetime and subscriptions.
 */
const activate = async (context: ExtensionContext) => {
	const outputChannel = window.createOutputChannel('ExplorerSorter');
	const state: SortState = { running: new Set(), queued: new Set(), output: outputChannel };

	if (context.extensionMode === ExtensionMode.Development) {
		outputChannel.show();
	}

	outputChannel.appendLine('Extension "ExplorerSorter" is now active!');
	const folders = workspace.workspaceFolders ?? [];
	context.subscriptions.push(outputChannel, watchConfiguration(state), ...folders.map((folder) => watchWorkspace(state, folder)), new Disposable(() => state.queued.clear()));

	for (const folder of folders) {
		await triggerWorkspaceSort(state, folder);
	}
};

/** VS Code disposes all subscriptions registered during activation. */
const deactivate = () => {
	// Nothing to deactivate
};

export { activate, deactivate };
