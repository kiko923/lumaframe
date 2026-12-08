import { randomUUID } from 'node:crypto';
import { open, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

export const defaultApiEndpoint = 'https://moonup.dev/v1';

export function normalizeApiEndpoint(input) {
  const url = typeof input === 'string' && URL.parse(input.trim());
  if (!url || !['https:', 'http:'].includes(url.protocol)) {
    throw new Error('请输入以 https:// 或 http:// 开头的 API 地址');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('API 地址只能包含域名、端口和路径');
  }
  const basePath = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${basePath.endsWith('/v1') ? basePath : `${basePath}/v1`}`;
}

const maxReferenceSize = 4 * 1024 * 1024;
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
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('请选择输入图片');
    if (info.size > maxReferenceSize) throw new Error('输入图片不能超过 4 MB');
    const bytes = Buffer.alloc(info.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > maxReferenceSize || (await handle.stat()).size !== used) {
      throw new Error('参考图已变化，请重新选择');
    }
    const image = bytes.subarray(0, used);
    const format = imageFormat(image);
    if (!format) throw new Error('请选用 PNG、JPEG、WebP 或 GIF 图片');
    return { name: path.basename(file), format, bytes: image };
  } finally {
    await handle.close();
  }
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

export async function listImageModels(apiKey, baseUrl = defaultApiEndpoint) {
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

async function readImageStream(body, type, onPreview) {
  const input = Readable.fromWeb(body);
  const lines = createInterface({ input, crlfDelay: Infinity });
  input.on('error', () => lines.close());
  let event = '';
  let data = [];
  try {
    for await (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      if (line !== '') continue;
      const message = data.join('\n');
      const eventName = event;
      event = '';
      data = [];
      if (!message) continue;
      if (message === '[DONE]') break;
      let payload;
      try {
        payload = JSON.parse(message);
      } catch {
        throw new Error('服务返回了格式无效的流式事件');
      }
      const name = payload?.type || eventName;
      if (name === 'error' || eventName === 'error' || payload?.error) {
        const detail = payload?.error?.message ?? payload?.message ?? '服务终止了流式生成';
        throw new Error(String(detail).slice(0, 1000));
      }
      if (name === `${type}.completed`) {
        if (typeof payload.b64_json !== 'string') throw new Error('最终事件缺少图片数据');
        return decodeImage(Buffer.from(payload.b64_json, 'base64'));
      }
      if (name === `${type}.partial_image` && typeof payload.b64_json === 'string') {
        const bytes = Buffer.from(payload.b64_json, 'base64');
        const format = imageFormat(bytes);
        if (format) onPreview?.({ bytes, format });
      }
    }
    if (input.errored) throw input.errored;
    throw new Error('流式连接已结束，未收到最终图片');
  } finally {
    lines.close();
    input.destroy();
  }
}

export async function requestImage(job, apiKey, image, baseUrl = defaultApiEndpoint, signal = AbortSignal.timeout(600_000), onPreview) {
  const fields = {
    model: job.model, prompt: job.prompt, n: 1, quality: job.quality, output_format: job.format,
  };
  if (job.size !== 'auto') fields.size = job.size;
  if (job.format !== 'png') fields.output_compression = job.compression;
  if (job.partialImages) {
    fields.stream = true;
    fields.partial_images = job.partialImages;
  }

  const headers = { Authorization: `Bearer ${apiKey}` };
  if (job.partialImages) headers.Accept = 'text/event-stream, application/json';
  let body;
  if (image) {
    body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.append(name, String(value));
    body.append('image', new Blob([image.bytes], { type: `image/${image.format}` }), image.name);
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(fields);
  }
  const endpoint = image ? 'edits' : 'generations';
  const response = await fetch(`${normalizeApiEndpoint(baseUrl)}/images/${endpoint}`, {
    method: 'POST', headers, body, signal,
  });
  if (!response.ok) throw await responseError(response, '生成失败', apiKey);
  if (response.body && /^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    return readImageStream(response.body, image ? 'image_edit' : 'image_generation', onPreview);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('图片服务返回了无效的 JSON 响应');
  }
  return decodeImage(await extractImage(payload, apiKey, baseUrl, signal));
}

export function createBatch({ job, apiKey, reference, emit, registerImage, baseUrl = defaultApiEndpoint }) {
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
        const { bytes, format } = await requestImage(job, apiKey, reference, baseUrl, undefined, preview => {
          emit({ preview: { ...preview, task } });
        });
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
      if (job.partialImages) emit({ completedPreviewTask: task });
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
      update('running', `开始${reference ? '图生图' : '文生图'} · ${job.count} 个请求 · 并发 ${job.concurrency}`, { reset: true });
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
