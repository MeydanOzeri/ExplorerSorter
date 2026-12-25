import { beforeEach, expect, it, vi } from 'vitest';
import { fsSpies, getTimes, reset, setTime, writes } from './sorterFixture.ts';

const paths = ['C:/repo/a', 'C:/repo/b', 'C:/repo/c'];
const wait = vi.fn<(delay: number) => Promise<void>>();

beforeEach(() => {
	reset();
	wait.mockImplementation(async (delay) => {
		if (wait.mock.calls.length > 4) {
			throw new Error('Unbounded retry');
		}

		vi.mocked(Date.now).mockReturnValue(Date.now() + delay);
	});
	vi.doMock('fs', () => fsSpies);
	vi.doMock('node:timers/promises', () => ({ setTimeout: wait }));
	vi.spyOn(Date, 'now').mockReturnValue(10000);
	setTime('a', 3000);
	setTime('b', 2000);
	setTime('c', 1000);
});

it('GivenCachedEntry_WhenIsCurrent_ThenDistinguishesSubMillisecondChangesAndDeletion', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	await new TimestampOrder(paths).apply();

	// Act
	setTime('a', 3000.1);
	setTime('b');
	fsSpies.lstatSync.mockClear();

	// Assert
	expect(paths.map(TimestampOrder.isCurrent)).toEqual([false, false, true]);
	expect(fsSpies.lstatSync).toHaveBeenCalledWith(paths[0], { throwIfNoEntry: false });
});

it('GivenOlderExternalTimestamp_WhenRepair_ThenUsesTheWriteClockAndPreservesNewerSiblings', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	setTime('a', 10020);
	await new TimestampOrder(paths).apply();
	setTime('b', 500);

	// Act
	TimestampOrder.repair(paths[1]);

	// Assert
	expect(getTimes('a', 'b', 'c')).toEqual([10020, 10000, 1000]);
	expect(writes()).toEqual(['b']);
});

it('GivenSameMtimeAndDifferentChangeTime_WhenRepair_ThenAdvancesBeyondPreviousTime', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	setTime('a', 10030);
	await new TimestampOrder(paths).apply();
	const entry = { ...fsSpies.lstatSync(paths[0])!, ctimeMs: 10000 };
	fsSpies.lstatSync.mockReturnValueOnce(entry).mockReturnValueOnce(entry);

	// Act
	TimestampOrder.repair(paths[0]);

	// Assert
	expect(getTimes('a')).toEqual([10031]);
	expect(TimestampOrder.isCurrent(paths[0])).toBe(true);
});

it('GivenRapidEditBeforeTheLastTimestamp_WhenRepair_ThenAdvancesPastTheCache', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	setTime('a', 10015);
	await new TimestampOrder(paths).apply();
	setTime('a', 9999);

	// Act
	TimestampOrder.repair(paths[0]);

	// Assert
	expect(getTimes('a')).toEqual([10016]);
});

it('GivenVanishedWriteTarget_WhenRepair_ThenForgetsThePreviousTimestamp', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	await new TimestampOrder(paths).apply();
	setTime('b', 5000);
	fsSpies.utimesSync.mockImplementationOnce(() => {
		throw Object.assign(new Error(), { code: 'ENOENT' });
	});

	// Act
	TimestampOrder.repair(paths[1]);
	setTime('b', 2000);

	// Assert
	expect(TimestampOrder.isCurrent(paths[1])).toBe(false);
});

it('GivenOrderedFiles_WhenApply_ThenLeavesAllTimestampsIntactOnStartup', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	const order = new TimestampOrder(paths);
	setTime('a', 2001);

	// Act
	await order.apply(paths);

	// Assert
	expect(writes()).toEqual([]);
	expect(paths.every(TimestampOrder.isCurrent)).toBe(true);
});

it('GivenNewSiblingGroupWithCachedPaths_WhenApply_ThenChecksActualDiskOrder', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	await new TimestampOrder(paths).apply();

	// Act
	await new TimestampOrder(paths.toReversed()).apply();

	// Assert
	expect(getTimes('a', 'b', 'c')).toEqual([3000, 3001, 3002]);
});

it('GivenRemovedSibling_WhenApply_ThenDropsItsCacheEvenWhenAnotherEntryAlreadyVanished', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	const order = new TimestampOrder(paths);
	await order.apply(paths);
	setTime('c');
	TimestampOrder.repair(paths[2]);

	// Act
	await order.apply([paths[0]]);

	// Assert
	expect(TimestampOrder.isCurrent(paths[1])).toBe(false);
	expect(TimestampOrder.isCurrent(paths[0])).toBe(true);
});

it('GivenPendingWatcherRepair_WhenApply_ThenWaitsOnlyBeyondTheLeadLimit', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	const order = new TimestampOrder(paths);
	await order.apply(paths);
	setTime('c', 10126);

	// Act
	TimestampOrder.repair(paths[2]);
	const immediate = getTimes('a', 'b', 'c');
	await order.apply(paths);

	// Assert
	expect(immediate).toEqual([3000, 10128, 10127]);
	expect(getTimes('a', 'b', 'c')).toEqual([10129, 10128, 10127]);
	expect(wait.mock.calls).toEqual([[129]]);
});

it('GivenDirectoryWithMultipleLinks_WhenApply_ThenOrdersItAndSkipsSymlinks', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	const entry = fsSpies.lstatSync(paths[0])!;
	fsSpies.lstatSync.mockReturnValueOnce({ ...entry, isSymbolicLink: () => true }).mockReturnValueOnce({ ...entry, nlink: 3, isFile: () => false });

	// Act
	await new TimestampOrder(paths).apply();

	// Assert
	expect(writes()).toEqual(['a']);
	expect(getTimes('a')).toEqual([3001]);
});

it('GivenFutureDatedInput_WhenApply_ThenDoesNotBlockOtherEntriesOrPropagateClockSkew', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	setTime('c', 86400000);
	setTime('a', 1000);

	// Act
	await new TimestampOrder(paths).apply();

	// Assert
	expect(getTimes('a', 'b', 'c')).toEqual([2001, 2000, 86400000]);
	expect(wait).not.toHaveBeenCalled();
});

it('GivenRoundedFilesystem_WhenApply_ThenUsesRepresentableTimesAndWaitsForTheClock', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	setTime('a', 2000);
	setTime('c', 10000);
	fsSpies.utimesSync.mockImplementation((path, _, modified) => setTime(path.slice(8), Math.floor(modified.getTime() / 2000) * 2000));

	// Act
	await new TimestampOrder(paths).apply();
	paths.forEach(TimestampOrder.repair);

	// Assert
	expect(getTimes('a', 'b', 'c')).toEqual([14000, 12000, 10000]);
	expect(wait.mock.calls).toEqual([[2000], [2000]]);
	expect(writes()).toEqual(['b', 'b', 'a']);
	expect(paths.every(TimestampOrder.isCurrent)).toBe(true);
	vi.mocked(Date.now).mockReturnValue(20000);
	setTime('a', 12000);
	TimestampOrder.repair(paths[0]);
	expect(getTimes('a')).toEqual([20000]);
});

it('GivenIgnoredTimestampWrites_WhenApply_ThenStopsAfterTheCoarseRetry', async () => {
	// Arrange
	const { default: TimestampOrder } = await import('../src/TimestampOrder.ts');
	setTime('a', 1000);
	fsSpies.utimesSync.mockImplementation(() => {});

	// Act
	const attempt = new TimestampOrder(paths).apply();

	// Assert
	await expect(attempt).rejects.toThrow('Cannot represent ordered timestamps for C:/repo/a');
	expect(writes()).toEqual(['a', 'a']);
});
