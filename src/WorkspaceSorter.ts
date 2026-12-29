import type { OrderRule } from './types/OrderRule.ts';

import { minimatch } from 'minimatch';
import { FileType, type WorkspaceFolder, Uri, workspace } from 'vscode';
import OrderRulesParser from './OrderRulesParser.ts';
import TimestampOrder from './TimestampOrder.ts';
import { getIgnoredDirectories, getWorkspaceSegments } from './workspacePaths.ts';

/** Apply workspace-relative rules using the Explorer's modified-time ordering. */
class WorkspaceSorter {
	static readonly #missingCodes = new Set<string | undefined>(['ENOENT', 'ENOTDIR', 'FileNotFound', 'FileNotADirectory']);
	static #orderedEntries = { directories: new Map<string, TimestampOrder>(), files: new Map<string, TimestampOrder>() };

	#workspaceFolder: WorkspaceFolder;
	#ignoredDirectories: Set<string>;

	static #ignoreMissingEntry = (error: unknown) => {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (!WorkspaceSorter.#missingCodes.has(code)) {
			throw error;
		}
	};

	/**
	 * Check whether a watcher event still matches our last timestamp.
	 * @param uri Changed file or folder.
	 * @returns True when the current timestamp matches the cached value.
	 */
	static isSelfTriggeredMtimeChange = (uri: Uri) => TimestampOrder.isCurrent(uri.fsPath);

	/**
	 * Repair sibling order for the changed entry and each affected ancestor.
	 * @param workspaceFolder Workspace owning the watcher.
	 * @param changedPath Path from the filesystem event.
	 */
	static enforcePreviousOrderOnMtimeChange = (workspaceFolder: WorkspaceFolder, changedPath: Uri) => {
		const segments = getWorkspaceSegments(workspaceFolder, changedPath);

		while (segments?.length) {
			const filePath = Uri.joinPath(workspaceFolder.uri, ...segments).fsPath;
			TimestampOrder.repair(filePath);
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

	#applyOrderRules = (entriesType: 'directories' | 'files', currentDirectory: Uri, orderedEntries: string[]) => {
		const cache = WorkspaceSorter.#orderedEntries[entriesType];
		const paths = orderedEntries.map((entry) => Uri.joinPath(currentDirectory, entry).fsPath);
		const order = cache.get(currentDirectory.fsPath) ?? new TimestampOrder(paths);
		cache.set(currentDirectory.fsPath, order);
		return order.apply(paths);
	};

	#sortDirectory = async (currentDirectory: Uri, directoryEntries: { directories: string[]; files: string[] }, orderRules: OrderRule[]) => {
		const orderedDirectories = this.#getOrderedEntries(currentDirectory, directoryEntries.directories, orderRules);
		await this.#applyOrderRules('directories', currentDirectory, orderedDirectories);
		const orderedFiles = this.#getOrderedEntries(currentDirectory, directoryEntries.files, orderRules);
		await this.#applyOrderRules('files', currentDirectory, orderedFiles);
	};

	#sortTree = async (currentDirectory: Uri, parentOrderRules: OrderRule[]): Promise<void> => {
		const { directories, files } = await this.#getDirectoryEntries(currentDirectory).catch((error) => {
			WorkspaceSorter.#ignoreMissingEntry(error);
			return { directories: [], files: [] };
		});
		const orderRules = await OrderRulesParser.getOrderRules(parentOrderRules, currentDirectory, files).catch((error) => {
			WorkspaceSorter.#ignoreMissingEntry(error);
			return parentOrderRules;
		});
		await this.#sortDirectory(currentDirectory, { directories, files }, orderRules);

		for (const directoryEntry of directories.filter((directoryEntry) => !this.#ignoredDirectories.has(directoryEntry))) {
			await this.#sortTree(Uri.joinPath(currentDirectory, directoryEntry), orderRules);
		}
	};

	/**
	 * Apply workspace ordering without opening the Explorer or changing focus.
	 * @returns A promise that resolves when the workspace traversal finishes.
	 */
	sort = () => this.#sortTree(this.#workspaceFolder.uri, []);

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
