import { app, BrowserWindow, ClipboardItem, clipboard, dialog, ipcMain, nativeImage, net, protocol, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaults, readDraft, validateJob } from '../shared/settings.mjs';
import { moveReference } from '../shared/references.mjs';
import { appendReferences, createBatch, listImageModels, readSelectedReferences } from './images.mjs';
import { createSettings } from './settings.mjs';
import { createHistory } from './history.mjs';
import { checkForUpdate } from './updates.mjs';

const page = new URL('../dist/index.html', import.meta.url);
const sessionOutputs = new Map();
let references = [];
let choosingReferences = false;
let window;
let settings;
let history;
let activeBatch;
let preparing = false;

protocol.registerSchemesAsPrivileged([
  { scheme: 'lumaframe', privileges: { standard: true, secure: true, stream: true, corsEnabled: true } },
]);

function registerImage(file, format) {
  const id = randomUUID();
  sessionOutputs.set(id, { file, format });
  return { id, url: `lumaframe://images/${id}` };
}

function publicImage({ file, ...entry }) {
  return { ...entry, url: `lumaframe://images/${entry.id}` };
}

function imageById(id) {
  return history.get(id) ?? sessionOutputs.get(id) ?? references.find(item => item.id === id);
}

function recordImage(file, details) {
  try {
    return publicImage(history.add(file, details));
  } catch {
    emit({ log: { time: Date.now(), level: 'error', message: '图片已保存，写入历史记录失败' } });
    return registerImage(file, details.format);
  }
}

function handle(channel, action) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== page.href || event.senderFrame.parent) {
      return { ok: false, error: '窗口连接已失效' };
    }
    try {
      return { ok: true, value: await action(...args) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

function emit(event) {
  if (!window || window.isDestroyed()) return;
  window.webContents.send('batch:event', event);
}

function installHandlers(initial, defaultOutputDir) {
  function resolveOutputDir(folder) {
    return typeof folder === 'string' && folder.trim() ? path.resolve(folder.trim()) : defaultOutputDir;
  }

  protocol.handle('lumaframe', async request => {
    const url = new URL(request.url);
    const image = url.hostname === 'images' && imageById(url.pathname.slice(1));
    if (request.method !== 'GET' || !image) return new Response(null, { status: 404 });
    if (url.searchParams.has('thumbnail')) {
      try {
        const thumbnail = await nativeImage.createThumbnailFromPath(image.file, { width: 144, height: 108 });
        if (!thumbnail.isEmpty()) return new Response(thumbnail.toPNG(), { headers: { 'Content-Type': 'image/png' } });
      } catch {
        // Fall back to the original for formats without a native thumbnail provider.
      }
    }
    try {
      const response = await net.fetch(pathToFileURL(image.file).href);
      return new Response(response.body, { status: response.status, headers: {
        'Content-Type': `image/${image.format}`, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
      } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  const startupUpdate = checkForUpdate(app.getVersion());
  let updateShown = false;
  handle('updates:check', async () => {
    const update = await startupUpdate;
    if (!update || updateShown) return null;
    updateShown = true;
    return update;
  });
  handle('updates:download', async () => {
    const update = await startupUpdate;
    if (!update) throw new Error('当前没有可下载的更新');
    await shell.openExternal(update.downloadUrl);
  });

  handle('settings:get', () => ({ ...settings.get(), defaultOutputDir, references: references.map(publicImage) }));
  handle('settings:reveal-key', () => settings.key());
  handle('models:list', async () => {
    const key = settings.key();
    if (!key) throw new Error('请先在连接设置中保存 API Key');
    return listImageModels(key, settings.get().apiEndpoint);
  });
  handle('settings:save', draft => settings.save(draft));
  handle('settings:connect', (endpoint, key) => settings.saveConnection(endpoint, key));
  handle('history:list', () => history.list().map(publicImage));
  handle('history:delete', ids => {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Error('请选择要删除的图片');
    return history.remove(ids);
  });

  handle('dialog:folder', async folder => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      defaultPath: resolveOutputDir(folder), properties: ['openDirectory', 'createDirectory'],
    });
    return filePaths[0];
  });
  handle('dialog:reference', async () => {
    if (choosingReferences || preparing || activeBatch) throw new Error('请稍后再添加参考图');
    choosingReferences = true;
    try {
      const { filePaths } = await dialog.showOpenDialog(window, {
        title: '选择参考图（可多选）',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
      });
      if (!filePaths.length) return null;
      const { images, skipped } = await appendReferences(references, filePaths);
      references = images;
      return { images: references.map(publicImage), skipped };
    } finally {
      choosingReferences = false;
    }
  });
  handle('references:remove', id => {
    if (choosingReferences || preparing || activeBatch) throw new Error('请稍后再移除参考图');
    references = id === null ? [] : references.filter(item => item.id !== id);
    return references.map(publicImage);
  });
  handle('references:move', (sourceId, targetId) => {
    if (choosingReferences || preparing || activeBatch) throw new Error('请稍后再调整参考图顺序');
    references = moveReference(references, sourceId, targetId);
    return references.map(publicImage);
  });

  handle('files:folder', async folder => {
    const target = resolveOutputDir(folder);
    try {
      if (!(await stat(target)).isDirectory()) throw new Error();
    } catch {
      throw new Error('输出目录尚未创建');
    }
    const error = await shell.openPath(target);
    if (error) throw new Error('无法打开输出目录');
  });
  handle('files:reveal', id => {
    const image = imageById(id);
    if (!image) throw new Error('图片已不在当前会话中');
    shell.showItemInFolder(image.file);
  });
  handle('files:copy', (id, png) => {
    const image = imageById(id);
    if (!image) throw new Error('找不到这张图片');
    const bitmap = png instanceof Uint8Array && ['webp', 'gif'].includes(image.format)
      ? nativeImage.createFromBuffer(Buffer.from(png))
      : nativeImage.createFromPath(image.file);
    if (bitmap.isEmpty()) throw new Error('无法读取图片，文件可能已移动或删除');
    return clipboard.write([new ClipboardItem({ 'image/png': new Blob([bitmap.toPNG()], { type: 'image/png' }) })]);
  });

  handle('batch:start', async (draft, referenceIds) => {
    if (activeBatch || preparing) throw new Error('当前批次仍在运行');
    if (choosingReferences) throw new Error('正在读取参考图，请稍后再试');
    preparing = true;
    try {
      const clean = readDraft(draft, initial);
      const job = validateJob({ ...clean, outputDir: resolveOutputDir(clean.outputDir) });
      const key = settings.key();
      if (!key) throw new Error('请先在连接设置中保存 API Key');
      const baseUrl = settings.get().apiEndpoint;
      const reference = job.mode === 'edit' ? await readSelectedReferences(references, referenceIds) : undefined;
      try {
        await mkdir(job.outputDir, { recursive: true });
        await access(job.outputDir, constants.W_OK);
      } catch {
        throw new Error('无法写入输出目录，请选择有写入权限的文件夹');
      }
      settings.save(clean);
      sessionOutputs.clear();
      activeBatch = createBatch({ job, apiKey: key, reference, emit, registerImage: recordImage, baseUrl });
      void activeBatch.run().catch(() => {
        emit({ phase: 'finished', log: { time: Date.now(), level: 'error', message: '队列意外结束' } });
      }).finally(() => { activeBatch = undefined; });
    } finally {
      preparing = false;
    }
  });
  handle('batch:stop', () => activeBatch?.stop());
}

function createWindow() {
  window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 760,
    minHeight: 640,
    backgroundColor: '#151619',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#151619', symbolColor: '#dedee0', height: 48 },
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.once('ready-to-show', () => window.show());
  void window.loadURL(page.href);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(() => {
    const initial = defaults('');
    const installDir = app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath();
    const defaultOutputDir = path.join(installDir, 'output');
    settings = createSettings(path.join(app.getPath('userData'), 'settings.json'), initial, safeStorage);
    history = createHistory(path.join(app.getPath('userData'), 'history'), file => shell.trashItem(file));
    installHandlers(initial, defaultOutputDir);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
