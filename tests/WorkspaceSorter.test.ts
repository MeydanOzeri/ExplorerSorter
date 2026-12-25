import { beforeEach, expect, it, vi } from 'vitest';
import { commands, createSorter, createDirectory as directory, fsSpies, getTimes, reset, setTime, settings, toUri, workspaceFs, writes } from './sorterFixture.ts';

beforeEach(reset);

it('GivenOutsideOrUncachedPath_WhenEnforcePreviousOrderOnMtimeChange_ThenSkipsWrites', async () => {
	// Arrange
	const { WorkspaceSorter, root } = await createSorter();

	// Act
	for (const uri of [root.uri, toUri('C:/repo/missing.ts'), toUri('C:/repo-copy/file.ts')]) {
		WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, uri);
	}

	// Assert
	expect(writes()).toEqual([]);
});

it('GivenNestedFile_WhenEnforcePreviousOrderOnMtimeChange_ThenRepairsChangedAncestorsAndFiles', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter();
	directory('', ['first/', 'src/']);
	directory('src', ['alpha.ts', 'beta.ts']);
	await sorter.sort();
	setTime('src', 3000);
	setTime('src/beta.ts', 5000);
	vi.spyOn(Date, 'now').mockReturnValue(5000);
	fsSpies.utimesSync.mockClear();

	// Act
	WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, toUri('C:/repo/src/beta.ts'));

	// Assert
	expect(writes()).toEqual(['src/beta.ts', 'src/alpha.ts', 'src', 'first']);
	expect(getTimes('src/alpha.ts', 'src/beta.ts')).toEqual([5002, 5001]);
	expect(getTimes('first')[0]).toBeGreaterThan(getTimes('src')[0]!);
});

it('GivenWindowsCaseChange_WhenEnforcePreviousOrderOnMtimeChange_ThenUsesWorkspaceCasing', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter(true);
	directory('', ['src/']);
	directory('src', ['alpha.ts']);
	await sorter.sort();
	setTime('src/alpha.ts', 2000);
	fsSpies.utimesSync.mockClear();

	// Act
	WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, toUri('c:\\REPO\\src\\alpha.ts'));

	// Assert
	expect(fsSpies.utimesSync.mock.calls.map(([path]) => path)).toEqual(['C:\\repo\\src\\alpha.ts']);
});

it('GivenDeletedFile_WhenEnforcePreviousOrderOnMtimeChange_ThenRepairsParentAndRetriesRecreatedFile', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter();
	directory('', ['src/']);
	directory('src', ['a.ts', 'gone.ts']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();
	setTime('src/gone.ts');
	setTime('src', 2000);

	// Act
	WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, toUri('C:/repo/src/gone.ts'));
	const restored = writes();
	fsSpies.utimesSync.mockClear();
	setTime('src/gone.ts', 3000);
	await sorter.sort();

	// Assert
	expect(restored).toEqual(['src']);
	expect(writes()).toEqual(['src/a.ts']);
	expect(getTimes('src/a.ts', 'src/gone.ts')).toEqual([3001, 3000]);
});

it('GivenMixedRules_WhenSort_ThenSpacesTimestampsAndOrdersDotFiles', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['src/', 'notes.md', '.env.md', 'zeta.ts', 'alpha.ts'], 'src\n**/*.md\n');
	directory('src', ['omega.ts', 'nested.ts']);

	// Act
	await sorter.sort();

	// Assert
	expect(getTimes('.env.md', 'notes.md', '.order', 'alpha.ts', 'zeta.ts')).toEqual([1004, 1003, 1002, 1001, 1000]);
	expect(getTimes('src/nested.ts', 'src/omega.ts')).toEqual([1001, 1000]);
	expect(fsSpies.utimesSync.mock.calls.every(([, access]) => access.getTime() === 500)).toBe(true);
});

it('GivenIgnoredFolders_WhenSort_ThenSkipsTheirContents', async () => {
	// Arrange
	settings.extraIgnoredDirectories = ['cache'];
	const { sorter } = await createSorter();
	directory('', ['.git/', 'cache/', 'src/']);
	directory('src', ['main.ts']);

	// Act
	await sorter.sort();

	// Assert
	expect(workspaceFs.readDirectory.mock.calls.map(([uri]) => uri.fsPath)).toEqual(['C:/repo', 'C:/repo/src']);
	expect(getTimes('.git', 'cache', 'src', 'src/main.ts')).toEqual([1002, 1001, 1000, 1000]);
});

it('GivenUnchangedOrder_WhenSort_ThenAvoidsRepeatedWrites', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter();
	directory('', ['alpha.ts', 'beta.ts']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();
	fsSpies.lstatSync.mockClear();

	// Act
	await new WorkspaceSorter(root).sort();

	// Assert
	expect(writes()).toEqual([]);
	expect(fsSpies.lstatSync).not.toHaveBeenCalled();
	expect(commands.executeCommand).not.toHaveBeenCalled();
});

it('GivenRemovedLastEntry_WhenSort_ThenPreservesRemainingEntriesWithoutInheritedRootRules', async () => {
	// Arrange
	const getOrderRules = vi.fn().mockResolvedValue([]);
	vi.doMock('../src/OrderRulesParser.ts', () => ({ default: { getOrderRules } }));
	const { sorter, root } = await createSorter();
	directory('', ['alpha.ts', 'beta.ts']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();

	// Act
	directory('', ['alpha.ts']);
	await sorter.sort();

	// Assert
	expect(getOrderRules.mock.calls).toEqual([
		[[], root.uri, ['alpha.ts', 'beta.ts']],
		[[], root.uri, ['alpha.ts']]
	]);
	expect(writes()).toEqual([]);
});

it('GivenRelativeRules_WhenSort_ThenMatchesExactAndGlobPathsOnBothPlatforms', async () => {
	// Arrange
	directory('', ['src/', 'root.ts'], 'src/beta.ts\nsrc/*eta.md');
	directory('src', ['alpha.ts', 'beta.ts', 'zeta.md']);
	const results = [];

	// Act
	for (const isWindows of [false, true]) {
		const { sorter } = await createSorter(isWindows);
		setTime('src/beta.ts', 1000);
		setTime('src/zeta.md', 1000);
		await sorter.sort();
		results.push(getTimes('.order', 'root.ts', 'src/beta.ts', 'src/zeta.md', 'src/alpha.ts'));
		vi.resetModules();
		fsSpies.utimesSync.mockClear();
	}

	// Assert
	const expected = [1001, 1000, 1002, 1001, 1000];
	expect(results).toEqual([expected, expected]);
});

it('GivenRootFolderGlob_WhenSort_ThenPrioritizesMatchingFoldersAtEveryDepth', async () => {
	// Arrange
	const { sorter } = await createSorter(true);
	directory('', ['Alpha/', 'Folder/', 'src/'], '**/Folder');
	directory('src', ['Alpha/', 'Folder/', 'sub/']);
	directory('src/sub', ['Alpha/', 'Folder/', 'widgets/']);
	directory('src/sub/widgets', ['Alpha/', 'Folder/']);

	// Act
	await sorter.sort();
	const prefixes = ['', 'src/', 'src/sub/', 'src/sub/widgets/'];
	const initial = prefixes.map((prefix) => getTimes(`${prefix}Folder`, `${prefix}Alpha`));
	fsSpies.utimesSync.mockClear();
	directory('', ['Alpha/', 'Folder/', 'src/'], '**/Alpha');
	await sorter.sort();
	const updated = prefixes.map((prefix) => getTimes(`${prefix}Alpha`, `${prefix}Folder`));

	// Assert
	for (const [first, second] of [...initial, ...updated]) {
		expect(first).toBeGreaterThan(second!);
	}
});

it('GivenNestedGlobs_WhenSort_ThenAppliesLocalRulesBeforeInheritedRulesOnlyInTheirSubtree', async () => {
	// Arrange
	const { sorter } = await createSorter(true);
	const files = ['alpha.ts', 'zeta.test.ts', 'notes.md'];
	directory('', ['src/'], 'src/**/*.test.ts');
	directory('src', ['feature/', 'sibling/']);
	directory('src/feature', ['widgets/'], '**/*.md');
	directory('src/feature/widgets', files);
	directory('src/sibling', files);

	// Act
	await sorter.sort();
	const initial = getTimes(...files.map((file) => `src/feature/widgets/${file}`));
	fsSpies.utimesSync.mockClear();
	directory('src/feature', ['widgets/'], 'src/feature/**/a*.ts');
	await sorter.sort();

	// Assert
	expect(initial).toEqual([1000, 1001, 1002]);
	expect(getTimes(...files.map((file) => `src/sibling/${file}`))).toEqual([1001, 1002, 1000]);
	expect(getTimes(...files.map((file) => `src/feature/widgets/${file}`))).toEqual([1004, 1003, 1002]);
	expect(writes()).toEqual(['src/feature/widgets/zeta.test.ts', 'src/feature/widgets/alpha.ts']);
});

it('GivenDifferentRuleTypes_WhenSort_ThenRespectsLiteralAndGlobSemantics', async () => {
	// Arrange
	const rules = [
		{ line: '**/beta.ts', lineType: 'exact' },
		{ line: 'src/beta[1].ts', lineType: 'glob' },
		{ line: 'src/z.ts', lineType: 'glob' }
	];
	vi.doMock('../src/OrderRulesParser.ts', () => ({ default: { getOrderRules: async () => rules } }));
	const { sorter } = await createSorter(true);
	directory('', ['src/']);
	directory('src', ['beta.ts', 'beta[1].ts', 'alpha.ts', 'z.ts']);

	// Act
	await sorter.sort();

	// Assert
	expect(getTimes('src/z.ts', 'src/alpha.ts', 'src/beta.ts', 'src/beta[1].ts')).toEqual([1003, 1002, 1001, 1000]);
});

it('GivenLocalAndUnmatchedRules_WhenSort_ThenOrdersChildAndLeavesRemainderLexical', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['src/', 'beta.ts', 'alpha.ts'], 'missing.ts');
	directory('src', ['visible.ts', '.hidden.ts'], 'src/.hidden.ts');

	// Act
	await sorter.sort();

	// Assert
	expect(getTimes('.order', 'alpha.ts', 'beta.ts', 'src/.hidden.ts', 'src/.order', 'src/visible.ts')).toEqual([1002, 1001, 1000, 1002, 1001, 1000]);
});

it('GivenChangedFileRules_WhenSort_ThenPreservesDirectoryTimestamps', async () => {
	// Arrange
	const { sorter } = await createSorter();
	const entries = ['folder/', 'alpha.ts', 'beta.ts'];
	directory('', entries);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();

	// Act
	directory('', entries, 'beta.ts');
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['.order', 'beta.ts']);
	expect(getTimes('beta.ts', '.order', 'alpha.ts')).toEqual([1003, 1002, 1001]);
});

it('GivenIdenticalSiblings_WhenSort_ThenCachesFilesAndFoldersSeparatelyPerParent', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['first/', 'second/']);

	for (const child of ['first', 'second']) {
		directory(child, ['a/', 'b/', 'alpha.ts', 'beta.ts']);
	}

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['first', 'first/a', 'first/alpha.ts', 'second/a', 'second/alpha.ts']);
	await sorter.sort();
	expect(commands.executeCommand.mock.calls).toEqual([['workbench.files.action.refreshFilesExplorer']]);
});

it('GivenFileBecomesDirectory_WhenSort_ThenRetainsNewDirectoryCache', async () => {
	// Arrange
	const { sorter, WorkspaceSorter } = await createSorter();
	directory('', ['alpha']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();

	// Act
	directory('', ['alpha/']);
	setTime('alpha', 2000);
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['alpha']);
	expect(WorkspaceSorter.isSelfTriggeredMtimeChange(toUri('C:/repo/alpha'))).toBe(true);
});

it('GivenSameLengthReordering_WhenSort_ThenDetectsChangesWithSharedPrefixOrSuffix', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['src/']);
	directory('src', ['alpha.ts', 'beta.ts', 'gamma.ts']);
	await sorter.sort();
	const changes = [];

	// Act
	for (const rules of ['src/beta.ts', 'src/beta.ts\nsrc/gamma.ts', 'src/gamma.ts']) {
		fsSpies.utimesSync.mockClear();
		directory('', ['src/'], rules);
		await sorter.sort();
		changes.push(getTimes('src/alpha.ts', 'src/beta.ts', 'src/gamma.ts'));
	}

	// Assert
	expect(changes).toEqual([
		[1002, 1003, 1000],
		[1002, 1004, 1003],
		[1005, 1004, 1006]
	]);
});

it('GivenEmptyAndSingleEntryFolders_WhenSort_ThenAvoidsSortingAndRuleReads', async () => {
	// Arrange
	const { sorter } = await createSorter();
	const sorted = vi.spyOn(Array.prototype, 'toSorted');

	// Act
	await sorter.sort();
	directory('', ['single.ts']);
	await sorter.sort();

	// Assert
	expect(workspaceFs.readDirectory).toHaveBeenCalledTimes(2);
	expect(workspaceFs.readFile).not.toHaveBeenCalled();
	expect(sorted).not.toHaveBeenCalled();
	expect(writes()).toEqual([]);
});

it.each(['ENOENT', 'ENOTDIR', 'FileNotFound'])('GivenDeletedDirectory%s_WhenSort_ThenAppliesRootGlobInLaterSubtrees', async (code) => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['gone/', 'src/'], '**/Folder');
	setTime('gone');
	workspaceFs.readDirectory
		.mockResolvedValueOnce([
			['gone', 2],
			['src', 2],
			['.order', 1]
		])
		.mockRejectedValueOnce({ code });
	directory('src', ['sub/', 'main.ts']);
	directory('src/sub', ['widgets/']);
	directory('src/sub/widgets', ['Alpha/', 'Folder/']);

	// Act
	await sorter.sort();

	// Assert
	expect(getTimes('src/sub/widgets/Folder', 'src/sub/widgets/Alpha')).toEqual([1001, 1000]);
	expect(commands.executeCommand.mock.calls).toEqual([['workbench.files.action.refreshFilesExplorer']]);
	expect(fsSpies.lstatSync.mock.calls.map(([path]) => path).filter((path) => path.startsWith('C:/repo/gone/'))).toEqual([]);
});

it('GivenMissingOrderFile_WhenSort_ThenRetainsInheritedRules', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['src/'], 'src/beta.ts');
	directory('src', ['alpha.ts', 'beta.ts'], 'src/alpha.ts');
	workspaceFs.readFile.mockResolvedValueOnce(new TextEncoder().encode('src/beta.ts')).mockRejectedValueOnce({ code: 'FileNotADirectory' });

	// Act
	await sorter.sort();

	// Assert
	expect(getTimes('src/beta.ts', 'src/.order', 'src/alpha.ts')).toEqual([1002, 1001, 1000]);
});

it('GivenMissingTimestampTarget_WhenSort_ThenContinuesAndRetriesReturningEntry', async () => {
	// Arrange
	const { sorter, WorkspaceSorter } = await createSorter();
	directory('', ['a.ts', 'b.ts']);
	fsSpies.utimesSync.mockImplementationOnce(() => {
		throw Object.assign(new Error(), { code: 'ENOTDIR' });
	});

	// Act
	await sorter.sort();
	const cached = WorkspaceSorter.isSelfTriggeredMtimeChange(toUri('C:/repo/a.ts'));
	await sorter.sort();

	// Assert
	expect(cached).toBe(false);
	expect(writes()).toEqual(['a.ts', 'a.ts']);
});

it('GivenSymbolicLinks_WhenSort_ThenSkipsLinkTargets', async () => {
	// Arrange
	const { sorter } = await createSorter();
	workspaceFs.readDirectory.mockResolvedValueOnce([
		['link', 64 | 2],
		['broken', 64],
		['linked.ts', 64 | 1],
		['real.ts', 1]
	]);

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual([]);
	expect(fsSpies.lstatSync.mock.calls).toEqual([['C:/repo/real.ts', { throwIfNoEntry: false }]]);
	expect(workspaceFs.readDirectory).toHaveBeenCalledOnce();
});

it('GivenPermissionErrors_WhenSort_ThenReportsReadAndWriteFailures', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['locked.ts'], 'locked.ts');
	const denied = Object.assign(new Error('Access denied'), { code: 'EACCES' });
	workspaceFs.readDirectory.mockRejectedValueOnce(denied).mockRejectedValueOnce(null);
	workspaceFs.readFile.mockRejectedValueOnce(denied);
	fsSpies.utimesSync.mockImplementationOnce(() => {
		throw denied;
	});

	// Act
	const results = [];

	for (let index = 0; index < 4; index++) {
		results.push(await sorter.sort().catch((error) => error));
	}

	// Assert
	expect(results).toEqual([denied, null, denied, denied]);
});
