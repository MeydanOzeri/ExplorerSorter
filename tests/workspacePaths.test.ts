import type { Uri, WorkspaceFolder } from 'vscode';

import { expect, it, vi } from 'vitest';
import { getWorkspaceSegments, getIgnoredDirectories } from '../src/workspacePaths.ts';

vi.mock('node:path', async () => ({ default: await import('node:path/win32') }));
const getConfiguration = vi.hoisted(() => vi.fn());
vi.mock('vscode', () => ({ workspace: { getConfiguration } }));

const folder = { uri: { fsPath: 'C:\\Workspace\\Repo' } } as WorkspaceFolder;

const mockUri = (fsPath: string) => ({ fsPath }) as Uri;

it('GivenFolderSettings_WhengetIgnoredDirectories_ThenCombinesBothLists', () => {
	// Arrange
	const get = vi.fn().mockReturnValueOnce(['bin']).mockReturnValueOnce(['cache']);
	getConfiguration.mockReturnValue({ get });

	// Act
	const ignored = getIgnoredDirectories(folder);

	// Assert
	expect(getConfiguration).toHaveBeenCalledWith('explorerSorter', folder);
	expect(get).toHaveBeenNthCalledWith(1, 'ignoredDirectories', []);
	expect(get).toHaveBeenNthCalledWith(2, 'extraIgnoredDirectories', []);
	expect(ignored).toEqual(new Set(['bin', 'cache']));
});

it('GivenWindowsPaths_WhengetWorkspaceSegments_ThenRespectsWorkspaceBoundaries', () => {
	// Arrange
	const paths = ['c:\\workspace\\repo', 'C:\\WORKSPACE\\Repo\\src\\a.ts', 'C:\\Workspace\\Repo2\\a.ts', 'D:\\Workspace\\Repo\\a.ts'];

	// Act
	const result = paths.map((value) => getWorkspaceSegments(folder, mockUri(value)));

	// Assert
	expect(result).toEqual([[], ['src', 'a.ts'], undefined, undefined]);
});

it('GivenDriveRoot_WhengetWorkspaceSegments_ThenKeepsFirstDirectoryName', () => {
	// Arrange
	const drive = { uri: mockUri('C:\\') } as WorkspaceFolder;

	// Act
	const segments = getWorkspaceSegments(drive, mockUri('c:\\src\\file.ts'));

	// Assert
	expect(segments).toEqual(['src', 'file.ts']);
});
