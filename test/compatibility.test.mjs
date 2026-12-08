import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createBatch, listImageModels, requestImage } from '../desktop/images.mjs';
import { createSettings } from '../desktop/settings.mjs';
import { createHistory } from '../desktop/history.mjs';
import { defaults, validateJob } from '../shared/settings.mjs';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Y1sAAAAASUVORK5CYII=', 'base64');

async function listen(context, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function temporaryDirectory(context) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lumaframe-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('已有 JSON 保留参数，连接成功后才持久化端点和加密密钥', async context => {
  const directory = await temporaryDirectory(context);
  const initial = defaults(directory);
  const url = await listen(context, (request, response) => {
    assert.equal(request.url, '/gateway/v1/models');
    if (request.headers.authorization === 'Bearer sample-key') {
      response.end(JSON.stringify({ data: [{ id: 'gpt-image-2.6-flare' }] }));
    } else {
      response.statusCode = 401;
      response.end('Invalid key');
    }
  });
  const encryption = {
    isEncryptionAvailable: () => true,
    encryptString: key => {
      assert.equal(key, 'sample-key');
      return Buffer.from('encrypted');
    },
    decryptString: ciphertext => {
      assert.equal(ciphertext.toString(), 'encrypted');
      return 'sample-key';
    },
  };
  const file = path.join(directory, 'settings.json');
  await writeFile(file, JSON.stringify({ draft: { prompt: '第一行\n第二行', count: '12', outputDir: directory } }));
  const store = createSettings(file, initial, encryption);
  assert.equal(store.get().apiEndpoint, 'https://moonup.dev/v1');
  assert.equal(store.get().draft.prompt, '第一行\n第二行');
  assert.equal(store.get().draft.count, '12');
  assert.equal(store.get().draft.partialImages, '0');
  const connection = await store.saveConnection(`${url}/gateway/`, 'sample-key');
  assert.equal(connection.apiEndpoint, `${url}/gateway/v1`);
  assert.deepEqual(connection.models, ['gpt-image-2.6-flare']);
  const saved = await readFile(file, 'utf8');
  await assert.rejects(store.saveConnection(`${url}/gateway/v1`, 'bad-key'), /401/);
  await assert.rejects(store.saveConnection(`${url}/untrusted/v1`), /请输入此 API 地址的密钥/);
  assert.equal(await readFile(file, 'utf8'), saved);
  store.save({ ...store.get().draft, quality: 'high' });
  assert.doesNotMatch(await readFile(file, 'utf8'), /sample-key/);
  const reopened = createSettings(file, initial, encryption);
  assert.equal(reopened.get().draft.quality, 'high');
  assert.equal(reopened.key(), 'sample-key');
  assert.equal(reopened.get().apiEndpoint, `${url}/gateway/v1`);
  assert.equal((await reopened.saveConnection(`${url}/gateway/v1/`)).hasKey, true);
});

test('文生图使用 JSON 并保存 Base64，图生图使用 multipart 并下载图片 URL', async context => {
  const calls = [];
  const url = await listen(context, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
    if (request.url === '/v1/images/generations') {
      response.end(JSON.stringify({ data: [{ b64_json: image.toString('base64') }] }));
    } else if (request.url === '/v1/images/edits') {
      response.end(JSON.stringify({ data: [{ url: '/image.png' }] }));
    } else {
      response.end(image);
    }
  });
  const job = validateJob(defaults('.'));
  const generated = await requestImage(job, 'test-key', undefined, url);
  assert.deepEqual(generated.bytes, image);
  assert.equal(calls[0].url, '/v1/images/generations');
  assert.deepEqual(JSON.parse(calls[0].body), {
    model: job.model, prompt: job.prompt, n: 1, quality: 'auto', output_format: 'png', size: '3840x2160',
  });

  const reference = { name: 'reference.png', format: 'png', bytes: image };
  const edited = await requestImage({ ...job, size: 'auto', format: 'webp', compression: 72 }, 'test-key', reference, url);
  assert.deepEqual(edited.bytes, image);
  assert.equal(calls[1].url, '/v1/images/edits');
  assert.match(calls[1].headers['content-type'], /^multipart\/form-data/);
  assert.match(calls[1].body, /name="image"; filename="reference.png"/);
  assert.match(calls[1].body, /name="output_compression"\r\n\r\n72/);
  assert.doesNotMatch(calls[1].body, /name="size"/);
  assert.equal(calls[2].url, '/image.png');
  assert.equal(calls[2].headers.authorization, 'Bearer test-key');
});

test('停止队列保留在途结果与失败信息，跳过未派发请求', async context => {
  const directory = await temporaryDirectory(context);
  const responses = [];
  const url = await listen(context, (_request, response) => {
    responses.push(response);
    if (responses.length !== 2) return;
    batch.stop();
    responses[0].end(JSON.stringify({ data: [{ image_b64: image.toString('base64') }] }));
    responses[1].statusCode = 503;
    responses[1].end(JSON.stringify({ error: { message: 'provider busy · test-key' } }));
  });
  const emitted = [];
  const batch = createBatch({
    job: { ...validateJob(defaults(directory)), count: 5, concurrency: 2 },
    apiKey: 'test-key', baseUrl: url, emit: event => emitted.push(event),
    registerImage: file => ({ file }),
  });
  await batch.run();
  assert.equal(responses.length, 2);
  const final = emitted.at(-1);
  assert.equal(final.phase, 'stopped');
  assert.deepEqual({ ...final.stats, average: 0 }, { total: 5, success: 1, failed: 1, running: 0, skipped: 3, average: 0 });
  assert.match(emitted.find(event => event.log.level === 'error').log.message, /503 · provider busy · \[已隐藏\]/);
  const [file] = await readdir(directory);
  assert.deepEqual(await readFile(path.join(directory, file)), image);
});

test('模型发现使用 Bearer 认证并按 ID 筛选和去重', async context => {
  const requests = [];
  const url = await listen(context, (request, response) => {
    requests.push([request.method, request.url, request.headers.authorization]);
    response.end(JSON.stringify({
      object: 'list',
      data: [
        { id: 'gpt-image-2.6-sunburst', display_name: 'GPT Image 2.6 Sunburst' },
        { id: 'gpt-5', display_name: 'Image Model' },
        { id: 'text-embedding-3-small' },
        { id: 'gpt-image-2.6-sunburst' },
        { id: 'gpt-image-1-mini' },
        { id: 'gpt-image-unrelated' },
        { id: { trim: true } },
        null,
      ],
    }));
  });
  assert.deepEqual(await listImageModels('test-key', url), ['gpt-image-2.6-sunburst', 'gpt-image-1-mini']);
  assert.deepEqual(requests, [['GET', '/v1/models', 'Bearer test-key']]);
});

test('模型发现区分空结果、无效响应和 HTTP 错误', async context => {
  const payloads = [
    [200, { data: [] }],
    [200, { data: [{ id: 'gpt-5' }] }],
    [200, { models: [] }],
    [401, { error: { message: 'Invalid test-key' } }],
  ];
  const url = await listen(context, (_request, response) => {
    const [status, payload] = payloads.shift();
    response.statusCode = status;
    response.end(JSON.stringify(payload));
  });
  assert.deepEqual(await listImageModels('test-key', url), []);
  assert.deepEqual(await listImageModels('test-key', url), []);
  await assert.rejects(listImageModels('test-key', url), /模型列表格式无效/);
  await assert.rejects(listImageModels('test-key', url), /401 · Invalid \[已隐藏\]/);
});

test('流式生成先交付预览，完成后返回最终图并支持自定义 API 路径', async context => {
  const calls = [];
  let releaseFinal;
  const readyForFinal = new Promise(resolve => { releaseFinal = resolve; });
  const url = await listen(context, async (request, response) => {
    const body = [];
    for await (const chunk of request) body.push(chunk);
    calls.push([request.url, Buffer.concat(body).toString()]);
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const name = request.url.endsWith('/edits') ? 'image_edit' : 'image_generation';
    const base64 = image.toString('base64');
    response.write(`:\r\n\r\nevent: ${name}.partial_image\r\nda`);
    response.write(`ta: {"b64_json":"${base64}"}\r\n\r\n`);
    await readyForFinal;
    response.end(`data: {"type":"${name}.completed","b64_json":"${base64}"}\n\n`);
  });
  const job = validateJob({ ...defaults('.'), partialImages: '2' });
  let preview;
  const result = await requestImage(job, 'test-key', undefined, `${url}/gateway/v1`, AbortSignal.timeout(3000), item => {
    preview = item;
    releaseFinal();
  });
  assert.deepEqual(preview.bytes, image);
  assert.deepEqual(result.bytes, image);
  assert.equal(calls[0][0], '/gateway/v1/images/generations');
  assert.equal(JSON.parse(calls[0][1]).stream, true);
  assert.equal(JSON.parse(calls[0][1]).partial_images, 2);

  const reference = { name: 'image.png', format: 'png', bytes: image };
  await requestImage(job, 'test-key', reference, `${url}/gateway`);
  assert.equal(calls[1][0], '/gateway/v1/images/edits');
  assert.match(calls[1][1], /name="stream"\r\n\r\ntrue/);
  assert.match(calls[1][1], /name="partial_images"\r\n\r\n2/);
});

test('流中错误和提前结束不会把预览当成最终图片', async context => {
  const events = [
    'event: error\ndata: {"error":{"message":"quota exceeded"}}\n\n',
    `event: image_generation.partial_image\ndata: {"b64_json":"${image.toString('base64')}"}\n\n`,
  ];
  const url = await listen(context, (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(events.shift());
  });
  const job = validateJob({ ...defaults('.'), partialImages: '1' });
  await assert.rejects(requestImage(job, 'test-key', undefined, url), /quota exceeded/);
  await assert.rejects(requestImage(job, 'test-key', undefined, url), /未收到最终图片/);
});

test('历史跨重启加载，批量删除保留无法移入回收站的记录', async context => {
  const directory = await temporaryDirectory(context);
  const storage = path.join(directory, 'history');
  const trash = async file => {
    if (file.endsWith('locked.png')) throw new Error('locked');
    await rm(file);
  };
  const store = createHistory(storage, trash);
  const first = path.join(directory, 'first.png');
  const locked = path.join(directory, 'locked.png');
  await writeFile(first, image);
  await writeFile(locked, image);
  const firstEntry = store.add(first, { format: 'png', name: 'first.png' });
  const lockedEntry = store.add(locked, { format: 'png', name: 'locked.png' });
  const reopened = createHistory(storage, trash);
  assert.equal(reopened.list().length, 2);
  assert.deepEqual(await reopened.remove([firstEntry.id, lockedEntry.id]), {
    removed: [firstEntry.id], failed: [lockedEntry.id],
  });
  assert.deepEqual(createHistory(storage, trash).list(), [lockedEntry]);
});
