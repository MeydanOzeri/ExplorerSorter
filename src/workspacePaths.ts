import path from 'node:path';
import { workspace, type Uri, type WorkspaceFolder } from 'vscode';

/**
 * Read the traversal and watcher exclusions for a workspace.
 * @param folder Workspace whose settings apply.
 * @returns Directory names to skip.
 */
export const getIgnoredDirectories = (folder: WorkspaceFolder) => {
	const config = workspace.getConfiguration('explorerSorter', folder);
	return new Set([...config.get<string[]>('ignoredDirectories', []), ...config.get<string[]>('extraIgnoredDirectories', [])]);
};

/**
 * Resolve a watcher event relative to its workspace, including Windows drive and case handling.
 * @param folder Workspace that owns the watcher.
 * @param uri Path reported by the watcher.
 * @returns Relative path segments, or undefined for paths outside the workspace.
 */
export const getWorkspaceSegments = (folder: WorkspaceFolder, uri: Uri) => {
	const relative = path.relative(folder.uri.fsPath, uri.fsPath);
	if (!relative) {
		return [];
	}

	const segments = relative.split(path.sep);
	if (path.isAbsolute(relative) || segments[0] === '..') {
		return undefined;
	}

	return segments;
};
