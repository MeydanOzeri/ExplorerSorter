import type { ExtensionContext, Uri } from 'vscode';

import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';

const createFiles = (root: string, count: number) => {
	const names = Array.from({ length: count }, (_, index) => `source-${String(index).padStart(3, '0')}.txt`).reverse();
	writeFileSync(join(root, '.order'), ['.order', ...names].join('\n'));

	for (const name of names) {
		writeFileSync(join(root, name), 'old');
		const past = new Date(Date.now() - 86400000);
		utimesSync(join(root, name), past, past);
	}

	return ['.order', ...names].map((name) => join(root, name));
};

const toUri = (fsPath: string) => ({ fsPath }) as Uri;

const createWorkspace = (root: string, change: (listener: (path: Uri) => void) => void) => ({
	workspaceFolders: [{ uri: toUri(root), name: 'repo' }],
	getConfiguration: () => ({ get: () => ['.git'] }),
	onDidChangeConfiguration: vi.fn(),
	createFileSystemWatcher: () => ({ onDidChange: change, onDidCreate: vi.fn(), onDidDelete: vi.fn() }),
	fs: {
		readFile: async (path: Uri) => readFileSync(path.fsPath),
		readDirectory: vi.fn(async () =>
			readdirSync(root)
				.filter((name) => name !== '.git')
				.map((name) => [name, 1])
		)
	}
});

/**
 * Run the extension against real files with deterministic delivery of VS Code events.
 * @param count Number of source files beside the order file.
 * @returns Paths, event controls, directory reads and actual modification times.
 */
export const openWorkspace = async (count: number) => {
	vi.resetModules();
	const root = mkdtempSync(join(tmpdir(), 'explorer-sorter-'));
	onTestFinished(() => rmSync(root, { force: true, recursive: true }));
	const paths = createFiles(root, count);
	let notify: (path: Uri) => void;
	const workspace = createWorkspace(root, (listener) => {
		notify = listener;
	});
	const appendLine = vi.fn<(line: string) => void>();
	vi.doMock('vscode', () => ({
		workspace,
		window: { createOutputChannel: () => ({ appendLine }) },
		ExtensionMode: { Development: 1 },
		Disposable: class {},
		RelativePattern: class {},
		FileType: { File: 1, Directory: 2 },
		Uri: { joinPath: (base: Uri, ...segments: string[]) => toUri(join(base.fsPath, ...segments)) }
	}));
	const { activate } = await import('../src/extension.ts');
	await activate({ subscriptions: [] } as unknown as ExtensionContext);
	return {
		root,
		paths,
		times: () => paths.map((path) => statSync(path, { bigint: true }).mtimeNs),
		change: (path: string) => notify(toUri(path)),
		read: workspace.fs.readDirectory,
		appendLine
	};
};
