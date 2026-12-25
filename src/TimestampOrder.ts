import { lstatSync, utimesSync, type Stats } from 'fs';
import { setTimeout as wait } from 'node:timers/promises';

/** Maintain one newest-first list of sibling files or directories. */
export default class TimestampOrder {
	static readonly #maxLeadMs = 128;

	static readonly #cache = new Map<
		string,
		{
			/** Modification time read back from disk, including fractional milliseconds. */
			mtimeMs: number;

			/** Change time distinguishes writes within the same modification-time tick. */
			ctimeMs: number;

			/** Sibling group responsible for immediate repairs. */
			order: TimestampOrder;
		}
	>();

	#isPending = true;
	#hasWrites = false;
	#step = 1;
	#paths: string[];

	static #matches = (path: string, entry: Stats | undefined) => {
		const cached = TimestampOrder.#cache.get(path);
		return !!cached && cached.mtimeMs === entry?.mtimeMs && cached.ctimeMs === entry.ctimeMs;
	};

	/**
	 * Identify notifications for a timestamp already observed on disk.
	 * @param path Absolute path from the watcher.
	 * @returns Whether the entry still has the recorded modification and change times.
	 */
	static isCurrent = (path: string) => TimestampOrder.#matches(path, lstatSync(path, { throwIfNoEntry: false }));

	/**
	 * Repair the affected prefix immediately, even during a workspace sort.
	 * @param path Entry reported by the watcher.
	 */
	static repair = (path: string) => {
		const order = TimestampOrder.#cache.get(path)?.order;
		if (order && !TimestampOrder.isCurrent(path)) {
			order.#repair(order.#paths.indexOf(path));
		}
	};

	#consumeWrites = () => {
		const changed = this.#hasWrites;
		this.#hasWrites = false;
		return changed;
	};

	#isLinked = (entry: Stats) => entry.isSymbolicLink() || (entry.nlink > 1 && entry.isFile());

	#read = (path: string) => {
		const entry = lstatSync(path, { throwIfNoEntry: false });

		if (!entry || this.#isLinked(entry) || Math.round(entry.mtimeMs) > Date.now() + TimestampOrder.#maxLeadMs) {
			TimestampOrder.#cache.delete(path);
			return undefined;
		}

		return entry;
	};

	#write = (path: string, entry: Stats, target: number) => {
		try {
			utimesSync(path, entry.atime, new Date(target));
			this.#hasWrites = true;
			return this.#read(path);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code !== 'ENOENT' && code !== 'ENOTDIR') {
				throw error;
			}

			TimestampOrder.#cache.delete(path);
			return undefined;
		}
	};

	#advance = (path: string, entry: Stats, minimum: number): Stats | number | undefined => {
		if (Math.round(entry.mtimeMs) >= minimum) {
			return entry;
		}

		const target = Math.ceil(minimum / this.#step) * this.#step;
		const lead = target - Date.now();

		if (lead > TimestampOrder.#maxLeadMs) {
			return lead;
		}

		const stored = this.#write(path, entry, target);

		if (stored && Math.round(stored.mtimeMs) < minimum) {
			if (this.#step === 2000) {
				throw new Error(`Cannot represent ordered timestamps for ${path}`);
			}

			this.#step = 2000;
			return this.#advance(path, stored, minimum);
		}

		return stored;
	};

	#getMinimum = (path: string, entry: Stats, minimum: number) => {
		const previous = TimestampOrder.#cache.get(path);
		if (!previous || TimestampOrder.#matches(path, entry)) {
			return minimum;
		}

		const now = Math.floor(Date.now() / this.#step) * this.#step;
		return Math.max(now, minimum, Math.round(previous.mtimeMs) + 1, Math.round(entry.mtimeMs) + 1);
	};

	#repair = (index: number) => {
		let minimum = -Infinity;
		const wasPending = this.#isPending;
		this.#isPending = true;

		for (; index >= 0; index--) {
			const path = this.#paths[index];
			const entry = this.#read(path);

			if (!entry) {
				continue;
			}

			const result = this.#advance(path, entry, this.#getMinimum(path, entry, minimum));
			if (typeof result === 'number') {
				return result;
			}

			if (result) {
				const { mtimeMs, ctimeMs } = result;
				TimestampOrder.#cache.set(path, { mtimeMs, ctimeMs, order: this });
				minimum = Math.round(mtimeMs) + 1;
			}
		}

		this.#isPending = wasPending;
		return 0;
	};

	/**
	 * Reconcile a new ordering, allowing the wall clock to catch up on large or coarse groups.
	 * @param paths Absolute paths in the desired Explorer order.
	 * @returns Whether this group wrote timestamps since the last completed sort.
	 */
	apply = async (paths = this.#paths) => {
		if (!this.#isPending && paths.length === this.#paths.length && paths.every((path, index) => path === this.#paths[index] && TimestampOrder.#cache.has(path))) {
			return this.#consumeWrites();
		}

		const retained = new Set(paths);

		for (const path of this.#paths) {
			if (!retained.has(path) && TimestampOrder.#cache.get(path)?.order === this) {
				TimestampOrder.#cache.delete(path);
			}
		}

		this.#paths = paths;
		let delay = this.#repair(paths.length - 1);

		while (delay) {
			await wait(delay);
			delay = this.#repair(paths.length - 1);
		}

		this.#isPending = false;
		return this.#consumeWrites();
	};

	/**
	 * Start tracking a set of siblings before their first sort.
	 * @param paths Initial paths in Explorer order.
	 */
	constructor(paths: string[]) {
		this.#paths = paths;
	}
}
