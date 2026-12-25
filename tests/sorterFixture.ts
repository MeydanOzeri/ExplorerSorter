import type { Uri, WorkspaceFolder, FileType } from 'vscode';

import { vi } from 'vitest';
import { posix, win32 } from 'node:path';

const folder = { uri: { fsPath: 'C:/repo' } } as WorkspaceFolder;
const directories = new Map<string, Array<[string, FileType]>>();
const orderFiles = new Map<string, string>();
const timestamps = new Map<string, number>();

/** Node filesystem calls backed by the timestamps actually stored by the fixture. */
const fsSpies = {
	lstatSync: vi.fn((path: string) => {
		const mtimeMs = timestamps.get(path.replaceAll('\\', '/'));
		return mtimeMs === undefined ? undefined : { mtimeMs, ctimeMs: mtimeMs, atime: new Date(500), nlink: 1, isFile: (): boolean => true, isSymbolicLink: (): boolean => false };
	}),
	utimesSync: vi.fn((path: string, _access: Date, modified: Date) => {
		timestamps.set(path.replaceAll('\\', '/'), modified.getTime());
	})
};

/** VS Code directory and rule file reads. */
const workspaceFs = {
	readDirectory: vi.fn(async (uri: Uri) => directories.get(uri.fsPath.replaceAll('\\', '/')) ?? []),
	readFile: vi.fn(async (uri: Uri) => new TextEncoder().encode(orderFiles.get(uri.fsPath.replaceAll('\\', '/')) ?? ''))
};

/** Native Explorer command invocations. */
const commands = { executeCommand: vi.fn<(command: string) => Promise<void>>() };

/** Workspace exclusions for the current test. */
const settings = { ignoredDirectories: ['.git'], extraIgnoredDirectories: [] as string[] };

/** Reset all test files, spies and cached sorter modules. */
const reset = () => {
	vi.resetModules();
	vi.doUnmock('../src/OrderRulesParser.ts');
	vi.restoreAllMocks();
	vi.clearAllMocks();
	workspaceFs.readDirectory.mockReset();
	workspaceFs.readFile.mockReset();
	fsSpies.lstatSync.mockReset();
	fsSpies.utimesSync.mockReset();
	timestamps.clear();
	directories.clear();
	orderFiles.clear();
	settings.extraIgnoredDirectories = [];
};

/** Create a URI for a mock filesystem entry.
 * @param fsPath Absolute mock path.
 * @returns A URI with the test path.
 */
const toUri = (fsPath: string) => ({ fsPath, path: fsPath }) as Uri;

const createVscodeMock = (separator: string) => {
	return {
		commands,
		FileType: {
			File: 1,
			Directory: 2
		},
		Uri: {
			joinPath: vi.fn((base: Uri, ...segments: string[]) => toUri([base.fsPath, ...segments].join(separator)))
		},
		workspace: {
			fs: workspaceFs,
			getConfiguration: vi.fn(() => ({
				get: vi.fn((key: keyof typeof settings) => settings[key])
			}))
		}
	};
};

/**
 * Load the sorter with a fresh workspace and selectable path conventions.
 * @param isWindows Use Windows path handling on all hosts.
 * @returns Sorter instance, class and workspace root.
 */
const createSorter = async (isWindows = false) => {
	const paths = isWindows ? win32 : posix;
	const root = isWindows ? { ...folder, uri: toUri('C:\\repo') } : folder;
	vi.doMock('node:path', () => ({ default: paths }));
	vi.doMock('fs', () => fsSpies);
	vi.doMock('vscode', () => createVscodeMock(paths.sep));
	const { default: WorkspaceSorter } = await import('../src/WorkspaceSorter.ts');
	return { sorter: new WorkspaceSorter(root), WorkspaceSorter, root };
};

/**
 * Populate a directory. A trailing slash denotes a child folder.
 * @param name Directory relative to the workspace root.
 * @param entries Names of its children.
 * @param rules Optional local order file contents.
 */
const createDirectory = (name: string, entries: string[], rules?: string) => {
	const key = name ? `C:/repo/${name}` : 'C:/repo';
	const children: Array<[string, FileType]> = entries.map((entry) => (entry.endsWith('/') ? [entry.slice(0, -1), 2] : [entry, 1]));

	if (rules !== undefined) {
		children.push(['.order', 1]);
		orderFiles.set(`${key}/.order`, rules);
	}

	for (const [child] of children) {
		const path = `${key}/${child}`;
		if (!timestamps.has(path)) {
			timestamps.set(path, 1000);
		}
	}

	directories.set(key, children);
};

/**
 * Simulate an external write or removal.
 * @param path Workspace-relative path.
 * @param time Milliseconds since epoch, or undefined for a missing entry.
 */
const setTime = (path: string, time?: number) => {
	if (time === undefined) {
		timestamps.delete(`C:/repo/${path}`);
	} else {
		timestamps.set(`C:/repo/${path}`, time);
	}
};

/**
 * Read the final timestamps in the requested order.
 * @param paths Workspace-relative paths.
 * @returns Modification times of the requested entries.
 */
const getTimes = (...paths: string[]) => paths.map((path) => timestamps.get(`C:/repo/${path}`));

/**
 * List timestamp writes in application order.
 * @returns Paths relative to the mock root.
 */
const writes = () => fsSpies.utimesSync.mock.calls.map(([filePath]) => filePath.replaceAll('\\', '/').slice('C:/repo/'.length));

export { commands, createSorter, createDirectory, fsSpies, getTimes, reset, setTime, settings, toUri, workspaceFs, writes };
