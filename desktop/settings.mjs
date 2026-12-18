import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readDraft } from '../shared/settings.mjs';
import { listImageModels, normalizeApiEndpoint } from './images.mjs';

// 1.0 的密钥绑定到固定服务，1.1 起保存参数时也可能写入该地址。
const legacyApiEndpoint = 'https://moonup.dev/v1';

export function createSettings(file, initial, encryption) {
  let state = { draft: initial, apiEndpoint: '' };
  let warning = '';
  let testing = false;
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const encryptedKey = typeof saved.encryptedKey === 'string' ? saved.encryptedKey : undefined;
    const endpoint = saved.apiEndpoint ?? (encryptedKey ? legacyApiEndpoint : '');
    const apiEndpoint = endpoint ? normalizeApiEndpoint(endpoint) : '';
    state = {
      draft: readDraft(saved.draft, initial),
      apiEndpoint: !encryptedKey && apiEndpoint === legacyApiEndpoint ? '' : apiEndpoint,
      encryptedKey,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') warning = '读取本地配置失败，已载入默认设置';
  }

  function get() {
    return { draft: state.draft, apiEndpoint: state.apiEndpoint, hasKey: Boolean(state.encryptedKey), warning };
  }

  function key() {
    if (!state.encryptedKey) return '';
    try {
      return encryption.decryptString(Buffer.from(state.encryptedKey, 'base64'));
    } catch {
      throw new Error('API Key 无法解密，请在连接设置中重新输入');
    }
  }

  function persist(next) {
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

  function save(draft) {
    return persist({ ...state, draft: readDraft(draft, initial) });
  }

  async function saveConnection(endpoint, submittedKey) {
    if (testing) throw new Error('正在测试连接');
    const apiEndpoint = normalizeApiEndpoint(endpoint);
    const suppliedKey = typeof submittedKey === 'string' ? submittedKey.trim() : '';
    const apiKey = suppliedKey || (apiEndpoint === state.apiEndpoint ? key() : '');
    if (!apiKey) throw new Error('请输入此 API 地址的密钥');
    if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new Error('API Key 格式无效，请检查空格和换行');
    testing = true;
    try {
      const models = await listImageModels(apiKey, apiEndpoint);
      if (suppliedKey && !encryption.isEncryptionAvailable()) {
        throw new Error('系统密钥加密暂不可用，配置未保存');
      }
      const encryptedKey = suppliedKey ? encryption.encryptString(apiKey).toString('base64') : state.encryptedKey;
      return { ...persist({ ...state, apiEndpoint, encryptedKey }), models };
    } finally {
      testing = false;
    }
  }

  return { get, key, save, saveConnection };
}
