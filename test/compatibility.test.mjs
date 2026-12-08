import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createBatch, listImageModels, requestImage } from '../desktop/images.mjs';
import { createSettings, parseLegacy } from '../desktop/settings.mjs';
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

test('旧版配置迁移保留尺寸、提示词和批量参数，并单独保存加密密钥', async context => {
  const directory = await temporaryDirectory(context);
  const initial = defaults(directory);
  const legacy = parseLegacy([
    '[settings]', 'api_key = sample-key', 'size = 4K 横图 16:9   3840×2160',
    'prompt = 第一行', '\t第二行', 'output_dir = output_images', 'total_requests = 12',
    'concurrency = 3', 'model = legacy-model', 'output_format = webp', 'compression = 81',
  ].join('\r\n'), directory, initial);
  const job = validateJob(legacy.draft);
  assert.equal(job.size, '3840x2160');
  assert.equal(job.prompt, '第一行\n第二行');
  assert.equal(job.outputDir, path.join(directory, 'output_images'));
  assert.equal(job.count, 12);
  assert.equal(job.concurrency, 3);
  assert.equal(job.compression, 81);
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
  const store = createSettings(file, initial, encryption);
  store.save(legacy.draft, legacy.apiKey);
  store.save({ ...legacy.draft, quality: 'high' });
  assert.doesNotMatch(await readFile(file, 'utf8'), /sample-key/);
  const reopened = createSettings(file, initial, encryption);
  assert.equal(reopened.get().draft.quality, 'high');
  assert.equal(reopened.key(), 'sample-key');
  reopened.save(legacy.draft, '');
  assert.equal(createSettings(file, initial, encryption).get().hasKey, false);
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
