import { beforeEach, expect, it, vi } from 'vitest';
import { createSorter, directory, fsSpies, reset, settings, toUri, workspaceFs, writes } from './sorterFixture.ts';

beforeEach(reset);

it('GivenCachedEntry_WhenisSelfTriggeredMtimeChange_ThenMatchesOnlyTheWrittenTime', async () => {
	// Arrange
	const { sorter, WorkspaceSorter } = await createSorter();
	directory('', ['alpha.ts', 'beta.ts']);
	vi.spyOn(Date, 'now').mockReturnValue(10_000);
	await sorter.sort();
	const file = toUri('C:/repo/alpha.ts');
	fsSpies.statSync.mockReturnValueOnce({ mtime: new Date(8900) }).mockReturnValueOnce(undefined);

	// Act
	const results = [file, file, file, toUri('C:/repo/new.ts')].map(WorkspaceSorter.isSelfTriggeredMtimeChange);

	// Assert
	expect(results).toEqual([true, false, false, false]);
	expect(fsSpies.statSync).toHaveBeenCalledTimes(3);
	expect(fsSpies.statSync).toHaveBeenCalledWith(file.fsPath, { throwIfNoEntry: false });
});

it('GivenOutsideOrUncachedPath_WhenenforcePreviousOrderOnMtimeChange_ThenSkipsWrites', async () => {
	// Arrange
	const { WorkspaceSorter, root } = await createSorter();

	// Act
	for (const uri of [root.uri, toUri('C:/repo/missing.ts'), toUri('C:/repo-copy/file.ts')]) {
		WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, uri);
	}

	// Assert
	expect(writes()).toEqual([]);
});

it('GivenNestedFile_WhenenforcePreviousOrderOnMtimeChange_ThenReusesOriginalTimestamps', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter();
	directory('', ['src/']);
	directory('src', ['alpha.ts', 'beta.ts']);
	await sorter.sort();
	const [parent, file] = fsSpies.utimesSync.mock.calls;
	fsSpies.utimesSync.mockClear();

	// Act
	WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, toUri('C:/repo/src/alpha.ts'));

	// Assert
	expect(writes()).toEqual(['src/alpha.ts', 'src']);
	expect(fsSpies.utimesSync.mock.calls).toEqual([file, parent]);
});

it('GivenWindowsCaseChange_WhenenforcePreviousOrderOnMtimeChange_ThenUsesWorkspaceCasing', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter(true);
	directory('', ['src/']);
	directory('src', ['alpha.ts']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();

	// Act
	WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, toUri('c:\\REPO\\src\\alpha.ts'));

	// Assert
	expect(fsSpies.utimesSync.mock.calls.map(([path]) => path)).toEqual(['C:\\repo\\src\\alpha.ts', 'C:\\repo\\src']);
});

it('GivenDeletedFile_WhenenforcePreviousOrderOnMtimeChange_ThenRestoresParentAndRetriesRecreatedFile', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter();
	directory('', ['src/']);
	directory('src', ['gone.ts']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear().mockImplementationOnce(() => {
		throw Object.assign(new Error(), { code: 'ENOENT' });
	});

	// Act
	WorkspaceSorter.enforcePreviousOrderOnMtimeChange(root, toUri('C:/repo/src/gone.ts'));
	const restored = writes();
	fsSpies.utimesSync.mockClear();
	await sorter.sort();

	// Assert
	expect(restored).toEqual(['src/gone.ts', 'src']);
	expect(writes()).toEqual(['src/gone.ts']);
});

it('GivenMixedRules_Whensort_ThenSpacesTimestampsAndOrdersDotFiles', async () => {
	// Arrange
	const { sorter } = await createSorter();
	vi.spyOn(Date, 'now').mockReturnValueOnce(10_000).mockReturnValueOnce(20_000);
	directory('', ['src/', 'notes.md', '.env.md', 'zeta.ts', 'alpha.ts'], 'src\n**/*.md\n');
	directory('src', ['omega.ts', 'nested.ts']);

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['src', '.env.md', 'notes.md', '.order', 'alpha.ts', 'zeta.ts', 'src/nested.ts', 'src/omega.ts']);
	expect(fsSpies.utimesSync.mock.calls.map(([, , time]) => time.getTime())).toEqual([10000, 7800, 6700, 5600, 4500, 3400, 18900, 17800]);
	expect(fsSpies.utimesSync.mock.calls.every(([, access, modified]) => access === modified)).toBe(true);
});

it('GivenIgnoredFolders_Whensort_ThenSkipsTheirContents', async () => {
	// Arrange
	settings.extraIgnoredDirectories = ['cache'];
	const { sorter } = await createSorter();
	directory('', ['.git/', 'cache/', 'src/']);
	directory('src', ['main.ts']);

	// Act
	await sorter.sort();

	// Assert
	expect(workspaceFs.readDirectory.mock.calls.map(([uri]) => uri.fsPath)).toEqual(['C:/repo', 'C:/repo/src']);
	expect(writes()).toEqual(['.git', 'cache', 'src', 'src/main.ts']);
});

it('GivenUnchangedOrder_Whensort_ThenAvoidsRepeatedWrites', async () => {
	// Arrange
	const { sorter, WorkspaceSorter, root } = await createSorter();
	directory('', ['alpha.ts', 'beta.ts']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();

	// Act
	await new WorkspaceSorter(root).sort();

	// Assert
	expect(writes()).toEqual([]);
});

it('GivenRemovedLastEntry_Whensort_ThenRecalculatesRemainingEntriesWithoutInheritedRootRules', async () => {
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
	expect(writes()).toEqual(['alpha.ts']);
});

it('GivenRelativeRules_Whensort_ThenMatchesExactAndGlobPathsOnBothPlatforms', async () => {
	// Arrange
	directory('', ['src/', 'root.ts'], 'src/beta.ts\nsrc/*eta.md');
	directory('src', ['alpha.ts', 'beta.ts', 'zeta.md']);
	const results = [];

	// Act
	for (const windows of [false, true]) {
		const { sorter } = await createSorter(windows);
		await sorter.sort();
		results.push(writes());
		vi.resetModules();
		fsSpies.utimesSync.mockClear();
	}

	// Assert
	const expected = ['src', '.order', 'root.ts', 'src/beta.ts', 'src/zeta.md', 'src/alpha.ts'];
	expect(results).toEqual([expected, expected]);
});

it('GivenRootFolderGlob_Whensort_ThenPrioritizesMatchingFoldersAtEveryDepth', async () => {
	// Arrange
	const { sorter } = await createSorter(true);
	directory('', ['Alpha/', 'Folder/', 'src/'], '**/Folder');
	directory('src', ['Alpha/', 'Folder/', 'sub/']);
	directory('src/sub', ['Alpha/', 'Folder/', 'widgets/']);
	directory('src/sub/widgets', ['Alpha/', 'Folder/']);

	// Act
	await sorter.sort();
	const initial = writes();
	fsSpies.utimesSync.mockClear();
	directory('', ['Alpha/', 'Folder/', 'src/'], '**/Alpha');
	await sorter.sort();
	const updated = writes();

	// Assert
	for (const prefix of ['', 'src/', 'src/sub/', 'src/sub/widgets/']) {
		expect(initial).toContain(`${prefix}Folder`);
		expect(initial.indexOf(`${prefix}Folder`)).toBeLessThan(initial.indexOf(`${prefix}Alpha`));
		expect(updated).toContain(`${prefix}Alpha`);
		expect(updated.indexOf(`${prefix}Alpha`)).toBeLessThan(updated.indexOf(`${prefix}Folder`));
	}
});

it('GivenNestedGlobs_Whensort_ThenAppliesLocalRulesBeforeInheritedRulesOnlyInTheirSubtree', async () => {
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
	const initial = writes();
	fsSpies.utimesSync.mockClear();
	directory('src/feature', ['widgets/'], 'src/feature/**/a*.ts');
	await sorter.sort();

	// Assert
	expect(initial.filter((path) => path.startsWith('src/feature/widgets/'))).toEqual([
		'src/feature/widgets/notes.md',
		'src/feature/widgets/zeta.test.ts',
		'src/feature/widgets/alpha.ts'
	]);
	expect(initial.filter((path) => path.startsWith('src/sibling/'))).toEqual(['src/sibling/zeta.test.ts', 'src/sibling/alpha.ts', 'src/sibling/notes.md']);
	expect(writes()).toEqual(['src/feature/widgets/alpha.ts', 'src/feature/widgets/zeta.test.ts', 'src/feature/widgets/notes.md']);
});

it('GivenDifferentRuleTypes_Whensort_ThenRespectsLiteralAndGlobSemantics', async () => {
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
	expect(writes()).toEqual(['src', 'src/z.ts', 'src/alpha.ts', 'src/beta.ts', 'src/beta[1].ts']);
});

it('GivenLocalAndUnmatchedRules_Whensort_ThenOrdersChildAndLeavesRemainderLexical', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['src/', 'beta.ts', 'alpha.ts'], 'missing.ts');
	directory('src', ['visible.ts', '.hidden.ts'], 'src/.hidden.ts');

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['src', '.order', 'alpha.ts', 'beta.ts', 'src/.hidden.ts', 'src/.order', 'src/visible.ts']);
});

it('GivenChangedFileRules_Whensort_ThenPreservesDirectoryTimestamps', async () => {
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
	expect(writes()).toEqual(['beta.ts', '.order', 'alpha.ts']);
});

it('GivenIdenticalSiblings_Whensort_ThenCachesFilesAndFoldersSeparatelyPerParent', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['first/', 'second/']);

	for (const child of ['first', 'second']) {
		directory(child, ['a/', 'b/', 'alpha.ts', 'beta.ts']);
	}

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['first', 'second', 'first/a', 'first/b', 'first/alpha.ts', 'first/beta.ts', 'second/a', 'second/b', 'second/alpha.ts', 'second/beta.ts']);
});

it('GivenFileBecomesDirectory_Whensort_ThenWritesNewDirectoryTimestamp', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['alpha']);
	await sorter.sort();
	fsSpies.utimesSync.mockClear();

	// Act
	directory('', ['alpha/']);
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['alpha']);
});

it('GivenSameLengthReordering_Whensort_ThenDetectsChangesWithSharedPrefixOrSuffix', async () => {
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
		changes.push(writes());
	}

	// Assert
	expect(changes).toEqual([
		['.order', 'src/beta.ts', 'src/alpha.ts', 'src/gamma.ts'],
		['src/beta.ts', 'src/gamma.ts', 'src/alpha.ts'],
		['src/gamma.ts', 'src/alpha.ts', 'src/beta.ts']
	]);
});

it('GivenEmptyAndSingleEntryFolders_Whensort_ThenAvoidsSortingAndRuleReads', async () => {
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
	expect(writes()).toEqual(['single.ts']);
});

it('GivenDeletedDirectory_Whensort_ThenAppliesRootGlobInLaterSubtrees', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['gone/', 'src/'], '**/Folder');
	workspaceFs.readDirectory
		.mockResolvedValueOnce([
			['gone', 2],
			['src', 2],
			['.order', 1]
		])
		.mockRejectedValueOnce({ code: 'FileNotFound' });
	directory('src', ['sub/', 'main.ts']);
	directory('src/sub', ['widgets/']);
	directory('src/sub/widgets', ['Alpha/', 'Folder/']);

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['gone', 'src', '.order', 'src/sub', 'src/main.ts', 'src/sub/widgets', 'src/sub/widgets/Folder', 'src/sub/widgets/Alpha']);
});

it('GivenMissingOrderFile_Whensort_ThenRetainsInheritedRules', async () => {
	// Arrange
	const { sorter } = await createSorter();
	directory('', ['src/'], 'src/beta.ts');
	directory('src', ['alpha.ts', 'beta.ts'], 'src/alpha.ts');
	workspaceFs.readFile.mockResolvedValueOnce(new TextEncoder().encode('src/beta.ts')).mockRejectedValueOnce({ code: 'FileNotADirectory' });

	// Act
	await sorter.sort();

	// Assert
	expect(writes()).toEqual(['src', '.order', 'src/beta.ts', 'src/.order', 'src/alpha.ts']);
});

it('GivenMissingTimestampTarget_Whensort_ThenContinuesAndRetriesReturningEntry', async () => {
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
	expect(fsSpies.statSync).not.toHaveBeenCalled();
	expect(writes()).toEqual(['a.ts', 'b.ts', 'a.ts', 'b.ts']);
});

it('GivenSymbolicLinks_Whensort_ThenSkipsLinkTargets', async () => {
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
	expect(writes()).toEqual(['real.ts']);
	expect(workspaceFs.readDirectory).toHaveBeenCalledOnce();
});

it('GivenPermissionErrors_Whensort_ThenReportsReadAndWriteFailures', async () => {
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
