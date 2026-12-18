import { randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { referenceCountLimit, referenceSizeLimitMB } from '../shared/settings.mjs';

export function normalizeApiEndpoint(input) {
  const address = typeof input === 'string' ? input.trim() : '';
  if (!address) throw new Error('请填写 API 端点');
  const explicit = address.includes('://') || /^https?:/i.test(address);
  const endpoint = explicit ? address : `https://${address}`;
  const url = URL.parse(endpoint);
  if (!url || !/^https?:\/\/[^/\\\s]/i.test(endpoint)) {
    throw new Error('请填写域名或完整的 HTTP、HTTPS 地址');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('API 地址只能包含域名、端口和路径');
  }
  const basePath = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${basePath.endsWith('/v1') ? basePath : `${basePath}/v1`}`;
}

const referenceSizeLimit = referenceSizeLimitMB * 1_000_000;
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegHeader = Buffer.from('ffd8ff', 'hex');
const gifHeader = /^GIF8[79]a$/;

export function imageFormat(bytes) {
  if (bytes.subarray(0, 8).equals(pngHeader)) return 'png';
  if (bytes.subarray(0, 3).equals(jpegHeader)) return 'jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (gifHeader.test(bytes.toString('ascii', 0, 6))) return 'gif';
  return undefined;
}

export async function readReference(file) {
  const info = await stat(file);
  if (!info.isFile()) throw new Error('请选择输入图片');
  if (info.size >= referenceSizeLimit) {
    throw new Error(`参考图必须小于 ${referenceSizeLimitMB} MB`);
  }
  // Keep the original files on disk when a batch shares many large references.
  const source = await openAsBlob(file);
  if (source.size !== info.size) throw new Error('参考图已变化，请重新选择');
  const header = Buffer.from(await source.slice(0, 12).arrayBuffer());
  const format = imageFormat(header);
  if (!format) throw new Error('请选用 PNG、JPEG、WebP 或 GIF 图片');
  const blob = source.slice(0, source.size, `image/${format}`);
  return { name: path.basename(file), format, blob, modified: info.mtimeMs };
}

async function loadReference(file) {
  try {
    return await readReference(file);
  } catch (error) {
    const reason = error.code ? '无法读取文件，请重新选择' : error.message;
    throw new Error(`${path.basename(file)} · ${reason}`);
  }
}

export async function appendReferences(current, files) {
  const seen = new Set(current.map(item => item.file.toLowerCase()));
  const additions = [];
  for (const file of files) {
    const key = file.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push(file);
  }
  if (current.length + additions.length > referenceCountLimit) {
    throw new Error(`最多可选 ${referenceCountLimit} 张参考图，还可添加 ${referenceCountLimit - current.length} 张`);
  }
  const entries = await Promise.all(additions.map(async file => {
    const { name, format, blob, modified } = await loadReference(file);
    return { id: randomUUID(), file, name, format, bytes: blob.size, modified };
  }));
  return { images: [...current, ...entries], skipped: files.length - entries.length };
}

export async function readSelectedReferences(current, ids) {
  if (!Array.isArray(ids) || !ids.length) throw new Error('请先选择参考图');
  if (ids.length > referenceCountLimit) throw new Error(`最多可选 ${referenceCountLimit} 张参考图`);
  if (ids.length !== current.length || current.some((item, index) => item.id !== ids[index])) {
    throw new Error('参考图列表已变化，请重新选择');
  }
  return Promise.all(current.map(async item => {
    const image = await loadReference(item.file);
    if (image.modified !== item.modified || image.blob.size !== item.bytes || image.format !== item.format) {
      throw new Error(`${item.name} 已变化，请移除后重新添加`);
    }
    return image;
  }));
}

async function responseError(response, operation, apiKey) {
  const text = await response.text();
  let detail = text;
  try {
    detail = JSON.parse(text)?.error?.message || text;
  } catch {
    // Some compatible providers return a plain-text error.
  }
  detail = String(detail).replaceAll(apiKey, '[已隐藏]').trim().slice(0, 1000);
  return new Error(`${operation} HTTP ${response.status}${detail ? ` · ${detail}` : ''}`);
}

async function fetchModelList(apiKey, baseUrl) {
  const response = await fetch(`${normalizeApiEndpoint(baseUrl)}/models`, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error('API 地址发生重定向，请填写最终地址');
  }
  if (!response.ok) throw await responseError(response, '访问模型列表失败', apiKey);
  return response.json();
}

export async function listImageModels(apiKey, baseUrl) {
  let payload;
  try {
    payload = await fetchModelList(apiKey, baseUrl);
  } catch (error) {
    if (['TimeoutError', 'AbortError'].includes(error.name)) throw new Error('连接测试超时，请重试');
    if (error instanceof TypeError) throw new Error('无法连接 API，请检查地址和网络');
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!Array.isArray(payload?.data)) throw new Error('服务返回的模型列表格式无效');
  const imageIds = new Set();
  for (const model of payload.data) {
    if (typeof model?.id !== 'string') continue;
    const id = model.id.trim();
    if (/^gpt-image-\d+(?:\.\d+)*(?:-[a-z\d]+)*$/.test(id)) imageIds.add(id);
  }
  return [...imageIds];
}

async function extractImage(payload, apiKey, baseUrl, signal) {
  const items = Array.isArray(payload?.data) ? payload.data : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const encoded = [item.b64_json, item.base64, item.image_b64].find(value => typeof value === 'string' && value);
    if (encoded) return Buffer.from(encoded, 'base64');
    if (typeof item.url === 'string' && item.url) {
      const url = new URL(item.url, baseUrl);
      const sameOrigin = url.origin === new URL(baseUrl).origin;
      if (url.protocol !== 'https:' && !sameOrigin) throw new Error('服务返回了不支持的图片链接');
      const headers = sameOrigin ? { Authorization: `Bearer ${apiKey}` } : {};
      const response = await fetch(url, { headers, signal });
      if (!response.ok) throw await responseError(response, '下载图片失败', apiKey);
      return Buffer.from(await response.arrayBuffer());
    }
  }
  throw new Error('服务未返回图片');
}

function decodeImage(bytes) {
  const format = imageFormat(bytes);
  if (!format) throw new Error('图片服务返回了无法识别的图片');
  return { bytes, format };
}

function referenceList(reference) {
  if (Array.isArray(reference)) return reference;
  return reference ? [reference] : [];
}

export async function requestImage(job, apiKey, reference, baseUrl, signal = AbortSignal.timeout(600_000)) {
  const images = referenceList(reference);
  if (job.mode === 'edit' && !images.length) throw new Error('请先选择参考图');
  if (images.length > referenceCountLimit) throw new Error(`最多可选 ${referenceCountLimit} 张参考图`);
  const fields = {
    model: job.model, prompt: job.prompt, n: 1, quality: job.quality, output_format: job.format,
  };
  if (job.size !== 'auto') fields.size = job.size;
  if (job.format !== 'png') fields.output_compression = job.compression;
  const headers = { Authorization: `Bearer ${apiKey}` };
  let body;
  if (images.length) {
    body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.append(name, String(value));
    const field = images.length === 1 ? 'image' : 'image[]';
    for (const image of images) body.append(field, image.blob, image.name);
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(fields);
  }
  const endpoint = images.length ? 'edits' : 'generations';
  const apiEndpoint = normalizeApiEndpoint(baseUrl);
  const response = await fetch(`${apiEndpoint}/images/${endpoint}`, {
    method: 'POST', headers, body, signal,
  });
  if (!response.ok) throw await responseError(response, '生成失败', apiKey);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('图片服务返回了无效的 JSON 响应');
  }
  return decodeImage(await extractImage(payload, apiKey, apiEndpoint, signal));
}

export function createBatch({ job, apiKey, reference, emit, registerImage, baseUrl }) {
  let next = 1;
  let stopRequested = false;
  let successTime = 0;
  let wallStart;
  const stats = { total: job.count, success: 0, failed: 0, running: 0, skipped: 0, average: 0 };
  const update = (phase, message, { level = 'info', result, reset = false } = {}) => emit({
    phase, stats: { ...stats }, result, reset, log: { message, level, time: Date.now() },
  });

  async function worker() {
    while (!stopRequested && next <= job.count) {
      const task = next++;
      stats.running++;
      update('running', `#${task} 已发送 · ${job.size} · ${job.format.toUpperCase()}`);
      const started = performance.now();
      let result;
      let errorMessage;
      try {
        const { bytes, format } = await requestImage(job, apiKey, reference, baseUrl);
        const stamp = new Date().toISOString().replace('T', '_').replace(/[:.]/g, '').replace('Z', '');
        const name = `img_${stamp}_${task}_${randomUUID().slice(0, 8)}.${format}`;
        const file = path.join(job.outputDir, name);
        try {
          await writeFile(file, bytes, { flag: 'wx' });
        } catch (error) {
          if (error.code !== 'EEXIST') await rm(file, { force: true }).catch(() => {});
          throw error;
        }
        const elapsed = (performance.now() - started) / 1000;
        const details = { name, bytes: bytes.length, format, elapsed, task, model: job.model, prompt: job.prompt, mode: job.mode };
        result = { ...details, ...registerImage(file, details) };
        stats.success++;
        successTime += elapsed;
        stats.average = successTime / stats.success;
      } catch (error) {
        stats.failed++;
        errorMessage = error.name === 'TimeoutError'
          ? '请求超时'
          : String(error.message).replaceAll(apiKey, '[已隐藏]');
      }
      stats.running--;
      const phase = stopRequested ? 'stopping' : 'running';
      if (result) {
        update(phase, `#${task} 已保存 · ${result.elapsed.toFixed(1)} 秒 · ${result.name}`, { level: 'success', result });
      } else {
        update(phase, `#${task} ${errorMessage}`, { level: 'error' });
      }
    }
  }

  return {
    async run() {
      wallStart = performance.now();
      const referenceCount = referenceList(reference).length;
      const mode = referenceCount ? `图生图 · ${referenceCount} 张参考图` : '文生图';
      update('running', `开始${mode} · ${job.count} 个请求 · 并发 ${job.concurrency}`, { reset: true });
      await Promise.all(Array.from({ length: Math.min(job.count, job.concurrency) }, worker));
      stats.skipped = job.count - next + 1;
      const time = ((performance.now() - wallStart) / 1000).toFixed(1);
      const summary = `成功 ${stats.success} · 失败 ${stats.failed} · 用时 ${time} 秒`;
      if (stopRequested) update('stopped', `队列已停止 · ${summary} · 跳过 ${stats.skipped}`);
      else update('finished', `队列完成 · ${summary}`);
    },
    stop() {
      if (stopRequested) return;
      stopRequested = true;
      stats.skipped = job.count - next + 1;
      update('stopping', '已停止派发，等待正在运行的请求结束');
    },
  };
}
