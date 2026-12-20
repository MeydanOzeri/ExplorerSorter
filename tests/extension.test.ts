import type { ExtensionContext, Uri as TestUri, WorkspaceFolder as TestWorkspaceFolder, ConfigurationChangeEvent as TestConfigurationEvent } from 'vscode';

import { beforeEach, describe, expect, it, vi } from 'vitest';

type TestWatcherRegistration = {
	baseFolder: TestWorkspaceFolder;
	pattern: string;
	changeListener: ((uri: TestUri) => void) | undefined;
	createListener: ((uri: TestUri) => void) | undefined;
	deleteListener: ((uri: TestUri) => void) | undefined;
};

const workspaceState = vi.hoisted(() => ({
	workspaceFolders: undefined as TestWorkspaceFolder[] | undefined,
	watcherRegistrations: [] as TestWatcherRegistration[],
	configListener: undefined as ((event: TestConfigurationEvent) => void) | undefined,
	ignoredDirectories: [] as string[],
	extraIgnoredDirectories: [] as string[],
	configurationRequests: [] as unknown[]
}));

const outputSpies = vi.hoisted(() => ({
	appendLine: vi.fn(),
	show: vi.fn()
}));

const workspaceSorterSpies = vi.hoisted(() => ({
	constructors: [] as unknown[],
	sort: vi.fn(async () => undefined),
	enforcePreviousOrderOnMtimeChange: vi.fn(),
	isSelfTriggeredMtimeChange: vi.fn<(uri: TestUri) => boolean>(() => false)
}));

const createUri = (fsPath: string) => ({ fsPath, toString: () => fsPath }) as TestUri;
const createWorkspaceFolder = (name: string, fsPath: string) => ({ name, uri: createUri(fsPath), index: 0 });
const createContext = (extensionMode: number) => ({ extensionMode, subscriptions: [] }) as unknown as ExtensionContext;

const flushPromises = async (times = 4) => {
	for (let index = 0; index < times; index++) {
		await Promise.resolve();
	}
};

vi.mock('../src/WorkspaceSorter.ts', () => {
	return {
		default: class {
			static enforcePreviousOrderOnMtimeChange = workspaceSorterSpies.enforcePreviousOrderOnMtimeChange;
			static isSelfTriggeredMtimeChange = workspaceSorterSpies.isSelfTriggeredMtimeChange;

			sort = workspaceSorterSpies.sort;

			constructor(workspaceFolder: unknown) {
				workspaceSorterSpies.constructors.push(workspaceFolder);
			}
		}
	};
});

const vscodeMock = {
	ExtensionMode: {
		Development: 1,
		Production: 2
	},
	Uri: {
		file: vi.fn((fsPath: string) => createUri(fsPath)),
		joinPath: (base: TestUri, ...segments: string[]) => createUri([base.fsPath, ...segments].join('/'))
	},
	RelativePattern: class {
		/** Root selected when registering the watcher. */
		baseFolder: TestWorkspaceFolder;

		/** Glob passed to the VS Code watcher. */
		pattern: string;

		/**
		 * Capture the watcher's scope.
		 * @param baseFolder Workspace root.
		 * @param pattern Watcher glob.
		 */
		constructor(baseFolder: TestWorkspaceFolder, pattern: string) {
			this.baseFolder = baseFolder;
			this.pattern = pattern;
		}
	},
	window: {
		createOutputChannel: vi.fn(() => outputSpies)
	},
	workspace: {
		get workspaceFolders() {
			return workspaceState.workspaceFolders;
		},
		getConfiguration: vi.fn((section: string, folder?: TestWorkspaceFolder) => ({
			get: vi.fn((key: string, defaultValue: string[]) => {
				workspaceState.configurationRequests.push({ section, folder, key, defaultValue });
				if (section !== 'explorerSorter') {
					return ['__invalid__'];
				}

				if (key === 'ignoredDirectories') {
					return workspaceState.ignoredDirectories;
				}

				if (key === 'extraIgnoredDirectories') {
					return workspaceState.extraIgnoredDirectories;
				}

				return defaultValue;
			})
		})),
		createFileSystemWatcher: vi.fn((relativePattern: { baseFolder: TestWorkspaceFolder; pattern: string }) => {
			const watcherRegistration: TestWatcherRegistration = {
				baseFolder: relativePattern.baseFolder,
				pattern: relativePattern.pattern,
				changeListener: undefined,
				createListener: undefined,
				deleteListener: undefined
			};
			workspaceState.watcherRegistrations.push(watcherRegistration);
			return {
				onDidChange: vi.fn((listener: (uri: TestUri) => void) => {
					watcherRegistration.changeListener = listener;
					return { dispose: vi.fn() };
				}),
				onDidCreate: vi.fn((listener: (uri: TestUri) => void) => {
					watcherRegistration.createListener = listener;
					return { dispose: vi.fn() };
				}),
				onDidDelete: vi.fn((listener: (uri: TestUri) => void) => {
					watcherRegistration.deleteListener = listener;
					return { dispose: vi.fn() };
				}),
				dispose: vi.fn()
			};
		}),
		onDidChangeConfiguration: vi.fn((listener: (event: TestConfigurationEvent) => void) => {
			workspaceState.configListener = listener;
			return { dispose: vi.fn() };
		})
	},
	Disposable: class {
		#callback: () => void;

		/** Run the registered cleanup. */
		dispose() {
			this.#callback();
		}

		/**
		 * Capture a subscription cleanup.
		 * @param callback Cleanup supplied by the extension.
		 */
		constructor(callback: () => void) {
			this.#callback = callback;
		}
	}
};

vi.mock('vscode', () => vscodeMock);

describe('extension', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		workspaceState.workspaceFolders = [createWorkspaceFolder('repo-a', 'C:/repo-a'), createWorkspaceFolder('repo-b', 'C:/repo-b')];
		workspaceState.watcherRegistrations = [];
		workspaceState.configListener = undefined;
		workspaceState.ignoredDirectories = [];
		workspaceState.extraIgnoredDirectories = [];
		workspaceState.configurationRequests = [];
		workspaceSorterSpies.constructors.length = 0;
		workspaceSorterSpies.sort.mockReset();
		workspaceSorterSpies.sort.mockResolvedValue(undefined);
		workspaceSorterSpies.enforcePreviousOrderOnMtimeChange.mockReset();
		workspaceSorterSpies.isSelfTriggeredMtimeChange.mockReset();
		workspaceSorterSpies.isSelfTriggeredMtimeChange.mockReturnValue(false);
	});
	it('GivenDevelopment_Whenactivate_ThenSortsAllWorkspacesAndShowsOutput', async () => {
		// Arrange
		vi.spyOn(Date, 'now').mockReturnValueOnce(100).mockReturnValueOnce(105).mockReturnValueOnce(200).mockReturnValueOnce(208);
		const context = createContext(vscodeMock.ExtensionMode.Development);
		const { activate } = await import('../src/extension.ts');

		// Act
		await activate(context);

		// Assert
		expect(workspaceSorterSpies.constructors).toEqual(workspaceState.workspaceFolders);
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(2);
		expect(vscodeMock.window.createOutputChannel).toHaveBeenCalledWith('ExplorerSorter');
		expect(vscodeMock.workspace.createFileSystemWatcher).toHaveBeenCalledTimes(2);
		expect(workspaceState.watcherRegistrations).toEqual([
			expect.objectContaining({ baseFolder: workspaceState.workspaceFolders?.[0], pattern: '**' }),
			expect.objectContaining({ baseFolder: workspaceState.workspaceFolders?.[1], pattern: '**' })
		]);
		expect(context.subscriptions).toHaveLength(5);
		expect(context.subscriptions).toContain(outputSpies);
		expect(outputSpies.appendLine).toHaveBeenCalledWith('Extension "ExplorerSorter" is now active!');
		expect(outputSpies.appendLine).toHaveBeenCalledWith('Sorting workspace repo-a on path: C:/repo-a');
		expect(outputSpies.appendLine).toHaveBeenCalledWith('Sorting workspace repo-b on path: C:/repo-b');
		expect(outputSpies.appendLine).toHaveBeenCalledWith('Workspace repo-a is sorted after 5ms.');
		expect(outputSpies.appendLine).toHaveBeenCalledWith('Workspace repo-b is sorted after 8ms.');
		expect(outputSpies.show).toHaveBeenCalledOnce();
	});
	it('GivenCreateAndDelete_Whenactivate_ThenRestoresImmediatelyAndDelaysOnlySorting', async () => {
		// Arrange
		let resolveSort: ((value: undefined) => void) | undefined;
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		workspaceSorterSpies.sort.mockImplementationOnce(
			() =>
				new Promise<undefined>((resolve) => {
					resolveSort = resolve;
				})
		);

		// Act
		workspaceState.watcherRegistrations[0].createListener?.(createUri('C:/repo-a/new.ts'));
		workspaceState.watcherRegistrations[0].deleteListener?.(createUri('C:/repo-a/deleted.ts'));

		// Assert
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(3);
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledTimes(2);
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledWith(
			workspaceState.workspaceFolders?.[0],
			expect.objectContaining({ fsPath: 'C:/repo-a/new.ts' })
		);
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledWith(
			workspaceState.workspaceFolders?.[0],
			expect.objectContaining({ fsPath: 'C:/repo-a/deleted.ts' })
		);
		resolveSort?.(undefined);
		await flushPromises();
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledTimes(2);
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(4);
	});
	it('GivenRapidChanges_Whenactivate_ThenRestoresEveryPathBeforeOneFollowUpSort', async () => {
		// Arrange
		let resolveSort: ((value: undefined) => void) | undefined;
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		workspaceSorterSpies.sort.mockImplementationOnce(
			() =>
				new Promise<undefined>((resolve) => {
					resolveSort = resolve;
				})
		);

		// Act
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/first.ts'));
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/second.ts'));
		workspaceState.watcherRegistrations[0].deleteListener?.(createUri('C:/repo-a/third.ts'));

		// Assert
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(3);
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange.mock.calls.map(([folder, uri]) => [folder.name, uri.fsPath])).toEqual([
			['repo-a', 'C:/repo-a/first.ts'],
			['repo-a', 'C:/repo-a/second.ts'],
			['repo-a', 'C:/repo-a/third.ts']
		]);
		resolveSort?.(undefined);
		await flushPromises();
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledTimes(3);
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(4);
	});
	it('GivenConfigurationChange_Whenactivate_ThenQueuesOnlyASort', async () => {
		// Arrange
		let resolveSort: ((value: undefined) => void) | undefined;
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		workspaceSorterSpies.sort.mockImplementationOnce(
			() =>
				new Promise<undefined>((resolve) => {
					resolveSort = resolve;
				})
		);
		const affectsConfiguration = vi.fn((key: string, folder?: unknown) => key === 'explorerSorter.ignoredDirectories' && folder === workspaceState.workspaceFolders?.[0]);

		// Act
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/file.ts'));
		workspaceState.configListener?.({ affectsConfiguration });
		resolveSort?.(undefined);
		await flushPromises();

		// Assert
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledWith(
			workspaceState.workspaceFolders?.[0],
			expect.objectContaining({ fsPath: 'C:/repo-a/file.ts' })
		);
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledTimes(1);
		expect(affectsConfiguration).toHaveBeenCalledWith('explorerSorter.ignoredDirectories', workspaceState.workspaceFolders?.[0]);
		expect(affectsConfiguration).toHaveBeenCalledWith('explorerSorter.extraIgnoredDirectories', workspaceState.workspaceFolders?.[0]);
		expect(affectsConfiguration).toHaveBeenCalledWith('explorerSorter.ignoredDirectories', workspaceState.workspaceFolders?.[1]);
		expect(affectsConfiguration).toHaveBeenCalledWith('explorerSorter.extraIgnoredDirectories', workspaceState.workspaceFolders?.[1]);
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(4);
	});
	it('GivenExcludedAndSelfTriggeredPaths_Whenactivate_ThenIgnoresEventsWithCurrentSettings', async () => {
		// Arrange
		workspaceState.ignoredDirectories = ['bin'];
		workspaceSorterSpies.isSelfTriggeredMtimeChange.mockImplementation((uri: TestUri) => uri.fsPath.endsWith('self.ts'));
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));

		// Act
		workspaceState.extraIgnoredDirectories = ['cache'];
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/self.ts'));
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/bin/generated.ts'));
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/cache/generated.ts'));
		await flushPromises();

		// Assert
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).not.toHaveBeenCalled();
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(2);
		expect(workspaceState.configurationRequests).toContainEqual({
			section: 'explorerSorter',
			folder: workspaceState.workspaceFolders?.[0],
			key: 'ignoredDirectories',
			defaultValue: []
		});
		expect(workspaceState.configurationRequests).toContainEqual({
			section: 'explorerSorter',
			folder: workspaceState.workspaceFolders?.[0],
			key: 'extraIgnoredDirectories',
			defaultValue: []
		});
	});
	it('GivenOutsidePaths_Whenactivate_ThenRejectsEventsBeforeReadingSettings', async () => {
		// Arrange
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		const watcher = workspaceState.watcherRegistrations[0];

		// Act
		watcher.changeListener?.(createUri('C:/repo-a-copy/file.ts'));
		watcher.changeListener?.(createUri('D:/repo-a/file.ts'));
		await flushPromises();

		// Assert
		expect(workspaceState.configurationRequests).toHaveLength(0);
		expect(workspaceSorterSpies.isSelfTriggeredMtimeChange).not.toHaveBeenCalled();
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).not.toHaveBeenCalled();
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(2);
	});
	it('GivenRootAndNestedEvents_Whenactivate_ThenReadsEachIgnoreSettingOncePerNestedEvent', async () => {
		// Arrange
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		const watcher = workspaceState.watcherRegistrations[0];

		// Act
		watcher.changeListener?.(watcher.baseFolder.uri);
		await flushPromises();
		watcher.changeListener?.(createUri('C:/repo-a/src/nested/file.ts'));

		// Assert
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(4);
		expect(workspaceState.configurationRequests).toHaveLength(2);
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenLastCalledWith(
			watcher.baseFolder,
			expect.objectContaining({ fsPath: 'C:/repo-a/src/nested/file.ts' })
		);
	});
	it('GivenDefaultSettings_Whenactivate_ThenProcessesUnlistedPaths', async () => {
		// Arrange
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));

		// Act
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/__invalid__/Stryker was here.ts'));
		await flushPromises();

		// Assert
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledWith(
			workspaceState.workspaceFolders?.[0],
			expect.objectContaining({ fsPath: 'C:/repo-a/__invalid__/Stryker was here.ts' })
		);
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(3);
	});
	it('GivenNoFolders_Whenactivate_ThenSkipsStartupSortAndHidesOutput', async () => {
		// Arrange
		workspaceState.workspaceFolders = undefined;
		const { activate } = await import('../src/extension.ts');

		// Act
		await activate(createContext(vscodeMock.ExtensionMode.Production));

		// Assert
		expect(workspaceSorterSpies.sort).not.toHaveBeenCalled();
		expect(workspaceSorterSpies.constructors).toHaveLength(0);
		expect(outputSpies.appendLine).toHaveBeenCalledTimes(1);
		expect(outputSpies.show).not.toHaveBeenCalled();
	});
	it('GivenRemovedFolders_Whenactivate_ThenIgnoresConfigurationChanges', async () => {
		// Arrange
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		workspaceState.workspaceFolders = undefined;

		// Act
		workspaceState.configListener?.({ affectsConfiguration: vi.fn(() => true) });

		// Assert
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(2);
	});
	it('GivenFailedRestore_Whenactivate_ThenReportsErrorAndStillSorts', async () => {
		// Arrange
		const { activate } = await import('../src/extension.ts');
		await activate(createContext(vscodeMock.ExtensionMode.Production));
		workspaceSorterSpies.enforcePreviousOrderOnMtimeChange.mockImplementationOnce(() => {
			throw new Error('Access denied');
		});

		// Act
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/file.ts'));

		// Assert
		expect(outputSpies.appendLine).toHaveBeenCalledWith('Watcher failed for C:/repo-a/file.ts: Access denied');
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(3);
	});
	it('GivenStringFailure_Whenactivate_ThenLogsTheMessage', async () => {
		// Arrange
		workspaceSorterSpies.sort.mockRejectedValueOnce('boom');
		const { activate } = await import('../src/extension.ts');

		// Act
		await activate(createContext(vscodeMock.ExtensionMode.Production));

		// Assert
		expect(outputSpies.appendLine).toHaveBeenCalledWith('sortWorkspace failed: boom');
	});
	it('GivenQueuedSort_Whenactivate_ThenDisposalCancelsOnlyTheFollowUpSort', async () => {
		// Arrange
		let resolveSort: ((value: undefined) => void) | undefined;
		workspaceSorterSpies.sort.mockRejectedValueOnce(new Error('boom'));
		const { activate, deactivate } = await import('../src/extension.ts');
		const context = createContext(vscodeMock.ExtensionMode.Production);
		await activate(context);
		workspaceSorterSpies.sort.mockImplementationOnce(
			() =>
				new Promise<undefined>((resolve) => {
					resolveSort = resolve;
				})
		);

		// Act
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/file.ts'));
		workspaceState.watcherRegistrations[0].changeListener?.(createUri('C:/repo-a/queued.ts'));
		context.subscriptions.at(-1)?.dispose();
		resolveSort?.(undefined);
		await flushPromises();
		deactivate();

		// Assert
		expect(outputSpies.appendLine).toHaveBeenCalledWith('sortWorkspace failed: boom');
		expect(workspaceSorterSpies.enforcePreviousOrderOnMtimeChange).toHaveBeenCalledWith(
			workspaceState.workspaceFolders?.[0],
			expect.objectContaining({ fsPath: 'C:/repo-a/queued.ts' })
		);
		expect(workspaceSorterSpies.sort).toHaveBeenCalledTimes(3);
		expect(() => context.subscriptions.at(-1)?.dispose()).not.toThrow();
	});
});
