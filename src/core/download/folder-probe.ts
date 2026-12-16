import { browser } from 'wxt/browser';
import { validSuggestion } from './suggestion';
import { errorName, type DirLike } from '../library/fs-handles';
import { folderAccess, type StoredFolder } from '../library/folder-store';
import { nameKey } from '../library/rename-plan';

export const AUTO_INBOX = 'Paper Rename Inbox';
const PREFIX = 'data:text/plain,PaperRename-';
const PROBE_KEY_PREFIX = 'folderProbe:';

export function safeFolderPath(path: string) {
  return (
    !!validSuggestion({ filename: path + '/check.txt' }) &&
    !path.includes('\\') &&
    path.split('/').every((p) => p && p !== '.' && p === p.trim())
  );
}

// Chrome ignores download({filename}) when the extension listens for filename decisions.
// Only the worker handles this path, and only for our own pending text downloads.
export async function probeSuggestion(url: string) {
  const token = url.slice(PREFIX.length);
  if (!url.startsWith(PREFIX) || !/^[a-f0-9-]{36}$/.test(token)) return;
  const key = PROBE_KEY_PREFIX + token;
  const path = (await browser.storage.session.get(key))[key];
  if (typeof path === 'string' && safeFolderPath(path))
    return validSuggestion({ filename: path + '/' + token + '.txt' });
}

async function readable(folder: StoredFolder, file: string, content: string) {
  try {
    const dir = folder.handle as DirLike;
    const probe = await (await dir.getFileHandle(file)).getFile();
    return probe.size === content.length && (await probe.text()) === content;
  } catch (error) {
    if (errorName(error) === 'NotFoundError') return false;
    throw error;
  }
}

// Verify identity by reading a one-use token through the selected handle. Never
// infer access from a basename or delete an arbitrary file through that handle.
export async function probeFolder(path: string, folder?: StoredFolder) {
  if (!safeFolderPath(path)) throw new Error('invalid download folder');
  const token = crypto.randomUUID();
  const file = token + '.txt';
  const url = PREFIX + token;
  const key = PROBE_KEY_PREFIX + token;
  const { downloads, storage } = browser;
  await storage.session.set({ [key]: path });
  try {
    const id = await downloads.download({
      url,
      filename: path + '/' + file,
      saveAs: false,
      conflictAction: 'uniquify',
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      const [item] = await downloads.search({ id });
      if (!item || item.state === 'interrupted') throw new Error('check interrupted');
      if (item.state === 'complete') {
        const target = item.filename.replaceAll('\\', '/');
        if (item.url !== url || !target.endsWith('/' + file)) throw new Error('unexpected check file');
        try {
          if (!nameKey(target).endsWith('/' + nameKey(path) + '/' + file))
            throw new Error('unexpected download location');
          return !folder || (await readable(folder, file, 'PaperRename-' + token));
        } finally {
          await downloads.removeFile(id);
          await downloads.erase({ id });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await downloads.cancel(id);
    throw new Error('check timeout');
  } finally {
    await storage.session.remove(key);
  }
}

export async function prepareFolder(root: StoredFolder, prior: StoredFolder | null, path?: string) {
  if ((await folderAccess(root.handle)) !== 'granted') throw new Error('library permission');
  // A download creates every missing parent directory, even if we remove the file.
  // Only check an explicitly requested direct path. Never guess it from a handle.
  if (path !== undefined) {
    if (nameKey(path.split('/').at(-1)!) !== nameKey(root.name) || !(await probeFolder(path, root)))
      throw new Error('wrong relative path');
    return { folder: root, directPath: path };
  }
  const reusable = prior?.name === AUTO_INBOX && (await folderAccess(prior.handle)) === 'granted' ? prior : undefined;
  const found = await probeFolder(AUTO_INBOX, reusable);
  return { folder: found && reusable ? reusable : null, directPath: undefined };
}
