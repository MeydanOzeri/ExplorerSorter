import type { Uri, WorkspaceFolder, FileType } from 'vscode';

import { vi } from 'vitest';
import { posix, win32 } from 'node:path';

const folder = { uri: { fsPath: 'C:/repo' } } as WorkspaceFolder;
const directories = new Map<string, Array<[string, FileType]>>();
const orderFiles = new Map<string, string>();

/** Node filesystem calls used to detect and restore timestamps. */
const fsSpies = {
	statSync: vi.fn<() => { mtime: Date } | undefined>(),
	utimesSync: vi.fn<(path: string, access: Date, modified: Date) => void>()
};

/** VS Code directory and rule file reads. */
const workspaceFs = {
	readDirectory: vi.fn(async (uri: Uri) => directories.get(uri.fsPath.replaceAll('\\', '/')) ?? []),
	readFile: vi.fn(async (uri: Uri) => new TextEncoder().encode(orderFiles.get(uri.fsPath.replaceAll('\\', '/')) ?? ''))
};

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
	fsSpies.statSync.mockReset().mockReturnValue({ mtime: new Date(0) });
	fsSpies.utimesSync.mockReset();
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
 * @param windows Use Windows path handling on all hosts.
 * @returns Sorter instance, class and workspace root.
 */
const createSorter = async (windows = false) => {
	const paths = windows ? win32 : posix;
	const root = windows ? { ...folder, uri: toUri('C:\\repo') } : folder;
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
const directory = (name: string, entries: string[], rules?: string) => {
	const key = name ? `C:/repo/${name}` : 'C:/repo';
	const children: Array<[string, FileType]> = entries.map((entry) => (entry.endsWith('/') ? [entry.slice(0, -1), 2] : [entry, 1]));

	if (rules !== undefined) {
		children.push(['.order', 1]);
		orderFiles.set(`${key}/.order`, rules);
	}

	directories.set(key, children);
};

const normalize = (value: string) => value.replaceAll('\\', '/');

/**
 * List timestamp writes in application order.
 * @returns Paths relative to the mock root.
 */
const writes = () => fsSpies.utimesSync.mock.calls.map(([filePath]) => normalize(filePath).slice('C:/repo/'.length));

export { createSorter, directory, fsSpies, reset, settings, toUri, workspaceFs, writes };
