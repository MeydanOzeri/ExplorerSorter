import type { OrderRule } from './types/OrderRule.ts';

import { minimatch } from 'minimatch';
import { FileType, type WorkspaceFolder, Uri, workspace } from 'vscode';
import { utimesSync, statSync } from 'fs';
import OrderRulesParser from './OrderRulesParser.ts';
import { getIgnoredDirectories, getWorkspaceSegments } from './workspacePaths.ts';

/** Apply workspace-relative rules using the Explorer's modified-time ordering. */
class WorkspaceSorter {
	static readonly #mtimeStep = 1100; // Space entries more than a second apart on coarse filesystems.
	static readonly #missingCodes = new Set<string | undefined>(['ENOENT', 'ENOTDIR', 'FileNotFound', 'FileNotADirectory']);
	static #cachedMtime = new Map<string, Date>();
	static #orderedEntries = { directories: new Map<string, string[]>(), files: new Map<string, string[]>() };

	#workspaceFolder: WorkspaceFolder;
	#ignoredDirectories: Set<string>;

	static #ignoreMissingEntry = (error: unknown) => {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (!WorkspaceSorter.#missingCodes.has(code)) {
			throw error;
		}
	};

	static #setMtime = (filePath: string, mtime: Date) => {
		try {
			utimesSync(filePath, mtime, mtime);
			WorkspaceSorter.#cachedMtime.set(filePath, mtime);
		} catch (error) {
			WorkspaceSorter.#ignoreMissingEntry(error);
			WorkspaceSorter.#cachedMtime.delete(filePath);
		}
	};

	/**
	 * Check whether a watcher event still matches our last timestamp.
	 * @param uri Changed file or folder.
	 * @returns True when the current timestamp matches the cached value.
	 */
	static isSelfTriggeredMtimeChange = (uri: Uri) => {
		const cachedMtime = WorkspaceSorter.#cachedMtime.get(uri.fsPath);
		if (!cachedMtime) {
			return false;
		}

		return statSync(uri.fsPath, { throwIfNoEntry: false })?.mtime.getTime() === cachedMtime.getTime();
	};

	/**
	 * Restore the changed entry and its parents without leaving the workspace.
	 * @param workspaceFolder Workspace owning the watcher.
	 * @param changedPath Path from the filesystem event.
	 */
	static enforcePreviousOrderOnMtimeChange = (workspaceFolder: WorkspaceFolder, changedPath: Uri) => {
		const segments = getWorkspaceSegments(workspaceFolder, changedPath);

		while (segments?.length) {
			const filePath = Uri.joinPath(workspaceFolder.uri, ...segments).fsPath;
			const cachedMtime = WorkspaceSorter.#cachedMtime.get(filePath);

			if (cachedMtime) {
				WorkspaceSorter.#setMtime(filePath, cachedMtime);
			}

			segments.pop();
		}
	};

	#getDirectoryEntries = async (currentDirectory: Uri) => {
		const directoryEntries: { directories: string[]; files: string[] } = { directories: [], files: [] };

		for (const directoryEntry of await workspace.fs.readDirectory(currentDirectory)) {
			if (directoryEntry[1] === FileType.Directory) {
				directoryEntries.directories.push(directoryEntry[0]);
			} else if (directoryEntry[1] === FileType.File) {
				directoryEntries.files.push(directoryEntry[0]);
			}
		}

		return directoryEntries;
	};

	#isExactEntryMatch = (currentDirectory: Uri, entry: string, orderLine: string) => {
		const currentEntryPath = Uri.joinPath(currentDirectory, entry).fsPath;
		const orderLinePath = Uri.joinPath(this.#workspaceFolder.uri, ...orderLine.split('/')).fsPath;
		return currentEntryPath === orderLinePath;
	};

	#isGlobEntryMatch = (currentDirectory: Uri, entry: string, orderLine: string) => {
		const currentEntryPath = Uri.joinPath(currentDirectory, entry).fsPath;
		const workspaceRelativePath = currentEntryPath.slice(this.#workspaceFolder.uri.fsPath.length + 1).replaceAll('\\', '/');
		return minimatch(workspaceRelativePath, orderLine, { dot: true });
	};

	#getOrderedEntries = (currentDirectory: Uri, entries: string[], orderRules: OrderRule[]) => {
		if (entries.length <= 1) {
			return entries;
		}

		const entriesWithAppliedRules = new Set<string>();
		const lexicographicallyOrderedEntries = entries.toSorted((entryA, entryB) => entryA.localeCompare(entryB));

		for (const orderRule of orderRules) {
			for (const entry of lexicographicallyOrderedEntries) {
				const isExactEntryMatch = orderRule.lineType === 'exact' && this.#isExactEntryMatch(currentDirectory, entry, orderRule.line);
				const isGlobEntryMatch = orderRule.lineType === 'glob' && this.#isGlobEntryMatch(currentDirectory, entry, orderRule.line);

				if (isExactEntryMatch || isGlobEntryMatch) {
					entriesWithAppliedRules.add(entry);
				}
			}
		}

		return [...entriesWithAppliedRules, ...lexicographicallyOrderedEntries.filter((entry) => !entriesWithAppliedRules.has(entry))];
	};

	#areSameOrder = (previous: string[], current: string[]) =>
		previous.length === current.length && current.every((filePath, index) => filePath === previous[index] && WorkspaceSorter.#cachedMtime.has(filePath));

	#applyOrderRules = (entriesType: 'directories' | 'files', currentDirectory: Uri, { orderedEntries, baseTime }: { orderedEntries: string[]; baseTime: number }) => {
		const cache = WorkspaceSorter.#orderedEntries[entriesType];
		const previous = cache.get(currentDirectory.fsPath);
		const paths = orderedEntries.map((entry) => Uri.joinPath(currentDirectory, entry).fsPath);

		if (previous && this.#areSameOrder(previous, paths)) {
			return;
		}

		paths.forEach((filePath, index) => {
			WorkspaceSorter.#setMtime(filePath, new Date(baseTime - index * WorkspaceSorter.#mtimeStep));
		});
		cache.set(currentDirectory.fsPath, paths);
	};

	#sortDirectory = (currentDirectory: Uri, directoryEntries: { directories: string[]; files: string[] }, orderRules: OrderRule[]) => {
		const orderedDirectories = this.#getOrderedEntries(currentDirectory, directoryEntries.directories, orderRules);
		const directoriesBaseTime = Date.now();
		this.#applyOrderRules('directories', currentDirectory, { orderedEntries: orderedDirectories, baseTime: directoriesBaseTime });
		const orderedFiles = this.#getOrderedEntries(currentDirectory, directoryEntries.files, orderRules);
		const filesBaseTime = directoriesBaseTime - (directoryEntries.directories.length + 1) * WorkspaceSorter.#mtimeStep;
		this.#applyOrderRules('files', currentDirectory, { orderedEntries: orderedFiles, baseTime: filesBaseTime });
	};

	/**
	 * Order the current directory and its non-ignored descendants.
	 * @param currentDirectory Directory to scan, starting at the workspace root.
	 * @param parentOrderRules Inherited rules, applied after local rules.
	 */
	sort = async (currentDirectory: Uri = this.#workspaceFolder.uri, parentOrderRules: OrderRule[] = []) => {
		const { directories, files } = await this.#getDirectoryEntries(currentDirectory).catch((error) => {
			WorkspaceSorter.#ignoreMissingEntry(error);
			return { directories: [], files: [] };
		});
		const orderRules = await OrderRulesParser.getOrderRules(parentOrderRules, currentDirectory, files).catch((error) => {
			WorkspaceSorter.#ignoreMissingEntry(error);
			return parentOrderRules;
		});
		this.#sortDirectory(currentDirectory, { directories, files }, orderRules);

		for (const directoryEntry of directories.filter((directoryEntry) => !this.#ignoredDirectories.has(directoryEntry))) {
			await this.sort(Uri.joinPath(currentDirectory, directoryEntry), orderRules);
		}
	};

	/**
	 * Start a sort with the current workspace settings.
	 * @param workspaceFolder Root for rule matching and directory exclusions.
	 */
	constructor(workspaceFolder: WorkspaceFolder) {
		this.#workspaceFolder = workspaceFolder;
		this.#ignoredDirectories = getIgnoredDirectories(workspaceFolder);
	}
}

export default WorkspaceSorter;
