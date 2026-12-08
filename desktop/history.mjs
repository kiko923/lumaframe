import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export function createHistory(directory, trashItem) {
  const entries = new Map();
  const deleting = new Set();
  mkdirSync(directory, { recursive: true });
  for (const name of readdirSync(directory)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
    try {
      const entry = JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
      if (name === `${entry.id}.json` && path.isAbsolute(entry.file)) entries.set(entry.id, entry);
    } catch {
      // An unreadable entry should not hide the rest of the history.
    }
  }

  function add(file, details) {
    const id = randomUUID();
    const entry = { ...details, id, file, createdAt: Date.now() };
    writeFileSync(path.join(directory, `${id}.json`), JSON.stringify(entry), { flag: 'wx' });
    entries.set(id, entry);
    return entry;
  }

  async function remove(ids) {
    const removed = [];
    const failed = [];
    for (const id of new Set(ids)) {
      const entry = entries.get(id);
      if (!entry || deleting.has(id)) continue;
      deleting.add(id);
      try {
        const info = await stat(entry.file).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (info) {
          if (!info.isFile()) throw new Error('图片路径已更改');
          await trashItem(entry.file);
        }
        await rm(path.join(directory, `${id}.json`), { force: true });
        entries.delete(id);
        removed.push(id);
      } catch {
        failed.push(id);
      } finally {
        deleting.delete(id);
      }
    }
    return { removed, failed };
  }

  return { add, remove, get: id => entries.get(id), list: () => [...entries.values()].sort((a, b) => b.createdAt - a.createdAt) };
}
