import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaults, readDraft, validateJob } from '../shared/settings.mjs';
import { createBatch, listImageModels, readReference } from './images.mjs';
import { createSettings, parseLegacy } from './settings.mjs';

const page = new URL('../dist/index.html', import.meta.url);
const paths = new Map();
let referenceId;
let window;
let settings;
let activeBatch;
let preparing = false;

protocol.registerSchemesAsPrivileged([
  { scheme: 'lumaframe', privileges: { standard: true, secure: true, stream: true } },
]);

function registerImage(file, format) {
  const id = randomUUID();
  paths.set(id, { file, format });
  return { id, url: `lumaframe://images/${id}` };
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
  if (window && !window.isDestroyed()) window.webContents.send('batch:event', event);
}

function installHandlers(initial, defaultOutputDir) {
  function resolveOutputDir(folder) {
    return typeof folder === 'string' && folder.trim() ? path.resolve(folder.trim()) : defaultOutputDir;
  }

  protocol.handle('lumaframe', async request => {
    const url = new URL(request.url);
    const image = url.hostname === 'images' && paths.get(url.pathname.slice(1));
    if (request.method !== 'GET' || !image) return new Response(null, { status: 404 });
    if (url.searchParams.has('thumbnail')) {
      try {
        const thumbnail = await nativeImage.createThumbnailFromPath(image.file, { width: 144, height: 108 });
        if (!thumbnail.isEmpty()) return new Response(thumbnail.toPNG(), { headers: { 'Content-Type': 'image/png' } });
      } catch {
        // Fall back to the original for formats without a native thumbnail provider.
      }
    }
    return net.fetch(pathToFileURL(image.file).href);
  });

  handle('settings:get', () => ({ ...settings.get(), defaultOutputDir }));
  handle('settings:reveal-key', () => settings.key());
  handle('models:list', async () => {
    const key = settings.key();
    if (!key) throw new Error('请先在连接设置中保存 API Key');
    try {
      return await listImageModels(key);
    } catch (error) {
      if (error.name === 'TimeoutError') throw new Error('获取模型超时，请重试');
      if (error instanceof TypeError) throw new Error('无法连接模型服务，请检查网络后重试');
      throw error;
    }
  });
  handle('settings:save', (draft, key) => settings.save(draft, typeof key === 'string' ? key : undefined));
  handle('settings:import', async () => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: [{ name: '旧版配置', extensions: ['ini'] }],
    });
    if (!filePaths.length) return null;
    const [file] = filePaths;
    const legacy = parseLegacy(await readFile(file, 'utf8'), path.dirname(file), initial);
    return settings.save(legacy.draft, legacy.apiKey || undefined);
  });

  handle('dialog:folder', async folder => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      defaultPath: resolveOutputDir(folder), properties: ['openDirectory', 'createDirectory'],
    });
    return filePaths[0];
  });
  handle('dialog:reference', async () => {
    const { filePaths } = await dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    });
    if (!filePaths.length) return null;
    const [file] = filePaths;
    const image = await readReference(file);
    paths.delete(referenceId);
    const result = registerImage(file, image.format);
    referenceId = result.id;
    return { ...result, name: image.name, bytes: image.bytes.length };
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
    const image = paths.get(id);
    if (!image) throw new Error('图片已不在当前会话中');
    shell.showItemInFolder(image.file);
  });

  handle('batch:start', async (draft, selectedReference) => {
    if (activeBatch || preparing) throw new Error('当前批次仍在运行');
    preparing = true;
    try {
      const clean = readDraft(draft, initial);
      const job = validateJob({ ...clean, outputDir: resolveOutputDir(clean.outputDir) });
      const key = settings.key();
      if (!key) throw new Error('请先在连接设置中保存 API Key');
      let reference;
      if (job.mode === 'edit') {
        const file = selectedReference === referenceId && paths.get(referenceId)?.file;
        if (!file) throw new Error('请先选择输入图片');
        reference = await readReference(file);
      }
      try {
        await mkdir(job.outputDir, { recursive: true });
        await access(job.outputDir, constants.W_OK);
      } catch {
        throw new Error('无法写入输出目录，请选择有写入权限的文件夹');
      }
      settings.save(clean);
      for (const id of paths.keys()) {
        if (id !== referenceId) paths.delete(id);
      }
      activeBatch = createBatch({ job, apiKey: key, reference, emit, registerImage });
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
    const defaultOutputDir = app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath();
    settings = createSettings(path.join(app.getPath('userData'), 'settings.json'), initial, safeStorage);
    installHandlers(initial, defaultOutputDir);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
