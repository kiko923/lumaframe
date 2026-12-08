import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readDraft, sizes } from '../shared/settings.mjs';

export function parseLegacy(source, baseDir, initial) {
  const fields = new Map();
  let section = '';
  let key;
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const text = line.trim();
    if (!text || /^[#;]/.test(text)) continue;
    const heading = /^\[([^\]]+)\]$/.exec(text);
    if (heading) {
      section = heading[1];
      key = undefined;
      continue;
    }
    if (section !== 'settings') continue;
    if (/^\s/.test(line) && key) {
      fields.set(key, `${fields.get(key)}\n${text}`);
      continue;
    }
    const field = /^([\w]+)\s*[=:]\s*(.*)$/.exec(text);
    if (field) {
      key = field[1].toLowerCase();
      fields.set(key, field[2]);
    }
  }
  if (fields.size === 0) throw new Error('所选文件缺少旧版 [settings] 配置');

  const legacySize = fields.get('size');
  const dimensions = legacySize?.match(/\b\d+\s*[×x]\s*\d+\b/i)?.[0].replace(/\s/g, '').replace('×', 'x').toLowerCase();
  const size = legacySize?.startsWith('auto') ? 'auto' : dimensions;
  const recognizedSize = sizes.some(([value]) => value === size);
  const outputDir = fields.get('output_dir');
  return {
    apiKey: fields.get('api_key')?.trim(),
    draft: readDraft({
      model: fields.get('model'),
      prompt: fields.get('prompt'),
      size: recognizedSize ? size : undefined,
      customSize: fields.get('custom_size') || (recognizedSize ? '' : dimensions),
      quality: fields.get('quality'),
      format: fields.get('output_format'),
      compression: fields.get('compression'),
      count: fields.get('total_requests'),
      concurrency: fields.get('concurrency'),
      outputDir: outputDir ? path.resolve(baseDir, outputDir) : undefined,
    }, initial),
  };
}

export function createSettings(file, initial, encryption) {
  let state = { draft: initial };
  let warning = '';
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    state = {
      draft: readDraft(saved.draft, initial),
      encryptedKey: typeof saved.encryptedKey === 'string' ? saved.encryptedKey : undefined,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') warning = '读取本地配置失败，已载入默认设置';
  }

  function get() {
    return { draft: state.draft, hasKey: Boolean(state.encryptedKey), warning };
  }

  function key() {
    if (!state.encryptedKey) return '';
    try {
      return encryption.decryptString(Buffer.from(state.encryptedKey, 'base64'));
    } catch {
      throw new Error('API Key 无法解密，请在连接设置中重新输入');
    }
  }

  function save(draft, newKey) {
    let encryptedKey = state.encryptedKey;
    if (typeof newKey === 'string') {
      const cleaned = newKey.trim();
      if (cleaned && !encryption.isEncryptionAvailable()) {
        throw new Error('系统密钥加密暂不可用，配置未保存');
      }
      encryptedKey = cleaned ? encryption.encryptString(cleaned).toString('base64') : undefined;
    }

    const next = { draft: readDraft(draft, initial), encryptedKey };
    const temporary = `${file}.${randomUUID()}.tmp`;
    mkdirSync(path.dirname(file), { recursive: true });
    try {
      writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
    state = next;
    warning = '';
    return get();
  }

  return { get, key, save };
}
