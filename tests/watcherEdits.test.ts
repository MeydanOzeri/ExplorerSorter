import { execFileSync } from 'node:child_process';
import { linkSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { openWorkspace } from './watcherFixture.ts';

const runGit = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.trustCtime=false', ...args], { cwd, encoding: 'utf8' });

const assertOrder = (times: bigint[]) => {
	const milliseconds = times.map((time) => (time + 500000n) / 1000000n);
	expect(milliseconds.every((time, index) => !index || milliseconds[index - 1] > time)).toBe(true);
};

const edit = (workspace: Awaited<ReturnType<typeof openWorkspace>>, index: number, content: string) => {
	const path = workspace.paths[index];
	const before = workspace.times();
	writeFileSync(path, content);
	const written = statSync(path, { bigint: true }).mtimeNs;
	workspace.change(path);
	const after = workspace.times();
	expect.soft(after[index]).toBeGreaterThanOrEqual(written);
	expect.soft(after[index]).toBeGreaterThan(before[index]);
	expect(after.slice(index + 1)).toEqual(before.slice(index + 1));
	assertOrder(after);
	return after;
};

it.each([3, 100])('GivenSameSizeEditIn%sFiles_WhenActivate_ThenGitSeesTheWriteAndWatcherSettles', async (count) => {
	// Arrange
	const workspace = await openWorkspace(count);
	const { root } = workspace;
	const index = count === 3 ? 2 : count;
	const name = basename(workspace.paths[index]);
	runGit(root, 'init', '--quiet');
	runGit(root, 'add', '--', name);
	expect(runGit(root, 'status', '--porcelain', '-uno')).toBe(`A  ${name}\n`);

	// Act
	const after = edit(workspace, index, 'new');
	await setImmediate();

	for (const path of workspace.paths) {
		workspace.change(path);
	}

	await setImmediate();

	// Assert
	expect(runGit(root, 'status', '--porcelain', '-uno')).toBe(`AM ${name}\n`);
	runGit(root, 'add', '--', name);
	expect(runGit(root, 'show', `:${name}`)).toBe('new');
	expect(workspace.times()).toEqual(after);
	expect(workspace.read).toHaveBeenCalledTimes(2);
	expect(workspace.appendLine.mock.calls.flat().join(' ')).not.toContain('failed');
});

it('GivenRapidEditsDuringSort_WhenActivate_ThenRepairsEachChangeBeforeTheQueuedSort', async () => {
	// Arrange
	const workspace = await openWorkspace(5);
	const gate = Promise.withResolvers<void>();
	const read = workspace.read.getMockImplementation()!;
	workspace.read.mockImplementationOnce(async () => {
		await gate.promise;
		return read();
	});

	// Act
	edit(workspace, 3, 'one');
	edit(workspace, 3, 'two');
	edit(workspace, 3, 'six');
	const final = edit(workspace, 2, 'ten');
	expect(workspace.read).toHaveBeenCalledTimes(2);
	gate.resolve();
	await setImmediate();

	// Assert
	expect(workspace.read).toHaveBeenCalledTimes(3);
	expect(workspace.times()).toEqual(final);
});

it('GivenTwoNamesForOneFile_WhenActivate_ThenTheirNotificationsSettle', async () => {
	// Arrange
	const workspace = await openWorkspace(2);
	const [, first, second] = workspace.paths;
	unlinkSync(second);
	linkSync(first, second);
	writeFileSync(first, 'new');

	// Act
	workspace.change(second);
	await setImmediate();
	const settled = workspace.times();

	for (const path of [first, second, first, second]) {
		workspace.change(path);
		await setImmediate();
	}

	// Assert
	expect(workspace.times()).toEqual(settled);
});
