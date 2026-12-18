import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  appendReferences, createBatch, listImageModels, normalizeApiEndpoint, readReference, readSelectedReferences, requestImage,
} from '../desktop/images.mjs';
import { createSettings } from '../desktop/settings.mjs';
import { createHistory } from '../desktop/history.mjs';
import { defaults, validateJob } from '../shared/settings.mjs';
import { moveReference } from '../shared/references.mjs';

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

test('API 端点支持域名、端口和子路径，自动补全 HTTPS 和 /v1', () => {
  for (const suffix of ['', '/', '/v1', '/v1/']) {
    assert.equal(normalizeApiEndpoint(` api.example.com${suffix} `), 'https://api.example.com/v1');
    assert.equal(normalizeApiEndpoint(`https://api.example.com${suffix}`), 'https://api.example.com/v1');
    assert.equal(normalizeApiEndpoint(`api.example.com:8443/gateway${suffix}`), 'https://api.example.com:8443/gateway/v1');
    assert.equal(normalizeApiEndpoint(`http://localhost:8080${suffix}`), 'http://localhost:8080/v1');
  }
  for (const invalid of ['', ' ', '/v1', 'https://', 'ftp://example.com', 'user@example.com', 'example.com?key=1', 'example.com#test']) {
    assert.throws(() => normalizeApiEndpoint(invalid));
  }
});

test('首次配置端点留空，旧版已保存的密钥仍关联原服务', async context => {
  const directory = await temporaryDirectory(context);
  const file = path.join(directory, 'settings.json');
  const initial = defaults(directory);
  const store = createSettings(file, initial, {});
  assert.equal(store.get().apiEndpoint, '');
  await assert.rejects(store.saveConnection('  ', 'sample-key'), /请填写 API 端点/);
  store.save({ ...initial, prompt: '测试' });
  const reopened = createSettings(file, initial, {});
  assert.equal(reopened.get().apiEndpoint, '');
  assert.equal(reopened.get().draft.prompt, '测试');
  await writeFile(file, JSON.stringify({ apiEndpoint: 'https://moonup.dev/v1' }));
  assert.equal(createSettings(file, initial, {}).get().apiEndpoint, '');
  await writeFile(file, JSON.stringify({ encryptedKey: Buffer.from('encrypted').toString('base64') }));
  const legacy = createSettings(file, initial, {});
  assert.equal(legacy.get().hasKey, true);
  assert.equal(legacy.get().apiEndpoint, 'https://moonup.dev/v1');
  await assert.rejects(legacy.saveConnection('api.example.com'), /请输入此 API 地址的密钥/);
});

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
  await writeFile(file, JSON.stringify({
    draft: { prompt: '第一行\n第二行', count: '12', partialImages: '3', outputDir: directory },
  }));
  const store = createSettings(file, initial, encryption);
  assert.equal(store.get().apiEndpoint, '');
  assert.equal(store.get().draft.prompt, '第一行\n第二行');
  assert.equal(store.get().draft.count, '12');
  assert.equal(Object.hasOwn(store.get().draft, 'partialImages'), false);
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

test('参考图支持小于 50 MB 的文件并校验大小边界', async context => {
  const directory = await temporaryDirectory(context);
  const file = path.join(directory, 'reference.png');
  await writeFile(file, image);
  await truncate(file, 49_999_999);
  const reference = await readReference(file);
  assert.equal(reference.blob.size, 49_999_999);
  assert.equal(reference.blob.type, 'image/png');
  await truncate(file, 50_000_000);
  await assert.rejects(readReference(file), /参考图必须小于 50 MB/);
});

test('参考图按选择顺序追加和去重，超限或无效文件保留原选择', async context => {
  const directory = await temporaryDirectory(context);
  const files = ['b.png', 'a.png', 'c.png'].map(name => path.join(directory, name));
  await Promise.all(files.map(file => writeFile(file, image)));
  const first = await appendReferences([], files.slice(0, 2));
  const { images, skipped } = await appendReferences(first.images, [files[1], files[2], files[2]]);
  assert.equal(skipped, 2);
  assert.deepEqual(images.map(entry => entry.file), files);
  assert.deepEqual(images.slice(0, 2), first.images);
  const invalid = path.join(directory, 'invalid.png');
  await writeFile(invalid, 'invalid');
  await assert.rejects(appendReferences(first.images, [files[2], invalid]), /invalid.png/);
  const extra = Array.from({ length: 15 }, (_, i) => path.join(directory, `${i}.png`));
  await assert.rejects(appendReferences(first.images, extra), /最多可选 16 张参考图，还可添加 14 张/);
  assert.deepEqual(first.images.map(entry => entry.file), files.slice(0, 2));

  const ids = images.map(item => item.id);
  await assert.rejects(readSelectedReferences(images, []), /请先选择参考图/);
  await assert.rejects(readSelectedReferences(images, [ids[0], ids[0], ids[2]]), /参考图列表已变化/);
  await assert.rejects(readSelectedReferences(images, [ids[0], 'output', ids[2]]), /参考图列表已变化/);
  await assert.rejects(readSelectedReferences(images, [...ids].reverse()), /参考图列表已变化/);
  await truncate(files[1], image.length + 1);
  await assert.rejects(readSelectedReferences(images, ids), /a.png 已变化/);
});

test('拖动参考图插入目标位置，上传内容与新编号一致', async context => {
  const directory = await temporaryDirectory(context);
  const files = ['a.png', 'b.png', 'c.png', 'd.png'].map(name => path.join(directory, name));
  await Promise.all(files.map(file => writeFile(file, image)));
  const { images } = await appendReferences([], files.slice(0, 3));
  const [a, b, c] = images;
  const first = moveReference(images, c.id, a.id);
  assert.deepEqual(first, [c, a, b]);
  assert.deepEqual(images, [a, b, c]);
  assert.deepEqual(moveReference(first, c.id, b.id), images);
  assert.deepEqual(moveReference(first, a.id, a.id), first);
  assert.throws(() => moveReference(first, 'missing', a.id), /参考图列表已变化/);
  assert.throws(() => moveReference(first, a.id, 'missing'), /参考图列表已变化/);
  const { images: updated } = await appendReferences(first.filter(item => item !== a), [files[3]]);
  assert.deepEqual(updated.map(item => item.name), ['c.png', 'b.png', 'd.png']);
  await assert.rejects(readSelectedReferences(first, images.map(item => item.id)), /参考图列表已变化/);
  const references = await readSelectedReferences(first, first.map(item => item.id));
  const job = validateJob({ ...defaults(directory), mode: 'edit', prompt: '图 1 的人物，图 2 的衣服，图 3 的背景' });
  let form;
  const url = await listen(context, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    form = await new Response(Buffer.concat(chunks), { headers: request.headers }).formData();
    response.end(JSON.stringify({ data: [{ b64_json: image.toString('base64') }] }));
  });
  await requestImage(job, 'test-key', references, url);
  assert.equal(form.get('prompt'), job.prompt);
  assert.deepEqual(form.getAll('image[]').map(file => file.name), ['c.png', 'a.png', 'b.png']);
});

test('并发图生图的每次请求都按编号提交 16 个 image[] 文件', async context => {
  const directory = await temporaryDirectory(context);
  const files = Array.from({ length: 16 }, (_, i) => path.join(directory, `图-${i + 1}.png`));
  const bytes = files.map((_, i) => Buffer.concat([image, Buffer.alloc(i + 1, i)]));
  await Promise.all(files.map((file, i) => writeFile(file, bytes[i])));
  const { images } = await appendReferences([], files);
  const reference = await readSelectedReferences(images, images.map(item => item.id));
  const job = { ...validateJob(defaults(directory)), mode: 'edit', count: 3, concurrency: 2 };
  const calls = [];
  const url = await listen(context, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ url: request.url, headers: request.headers, body: Buffer.concat(chunks) });
    response.end(JSON.stringify({ data: [{ b64_json: image.toString('base64') }] }));
  });
  await assert.rejects(requestImage(job, 'test-key', [], url), /请先选择参考图/);
  await assert.rejects(requestImage(job, 'test-key', [...reference, reference[0]], url), /最多可选 16 张/);
  const events = [];
  const batch = createBatch({
    job, reference, apiKey: 'test-key', baseUrl: url,
    emit: entry => events.push(entry), registerImage: file => ({ file }),
  });
  await batch.run();
  assert.equal(events.at(-1).stats.success, 3);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.url, '/v1/images/edits');
    assert.equal(call.headers.authorization, 'Bearer test-key');
    const form = await new Response(call.body, { headers: call.headers }).formData();
    assert.equal(form.get('prompt'), job.prompt);
    assert.equal(form.get('n'), '1');
    assert.equal(form.has('image'), false);
    const uploads = form.getAll('image[]');
    assert.equal(uploads.length, 16);
    for (const [index, upload] of uploads.entries()) {
      assert.equal(upload.name, path.basename(files[index]));
      assert.equal(upload.type, 'image/png');
      assert.deepEqual(Buffer.from(await upload.arrayBuffer()), bytes[index]);
    }
  }
});

test('文生图使用 JSON 并保存 Base64，图生图使用 multipart 并下载图片 URL', async context => {
  const calls = [];
  const url = await listen(context, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({ url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
    if (request.url === '/gateway/v1/images/generations') {
      response.end(JSON.stringify({ data: [{ b64_json: image.toString('base64') }] }));
    } else if (request.url === '/gateway/v1/images/edits') {
      response.end(JSON.stringify({ data: [{ url: '/image.png' }] }));
    } else {
      response.end(image);
    }
  });
  const job = validateJob(defaults('.'));
  const generated = await requestImage(job, 'test-key', undefined, url + '/gateway/v1');
  assert.deepEqual(generated.bytes, image);
  assert.equal(calls[0].url, '/gateway/v1/images/generations');
  assert.deepEqual(JSON.parse(calls[0].body), {
    model: job.model, prompt: job.prompt, n: 1, quality: 'auto', output_format: 'png', size: '3840x2160',
  });

  const directory = await temporaryDirectory(context);
  const file = path.join(directory, 'reference.png');
  await writeFile(file, image);
  const reference = await readReference(file);
  const edited = await requestImage({ ...job, size: 'auto', format: 'webp', compression: 72 }, 'test-key', reference, url + '/gateway');
  assert.deepEqual(edited.bytes, image);
  assert.equal(calls[1].url, '/gateway/v1/images/edits');
  assert.match(calls[1].headers['content-type'], /^multipart\/form-data/);
  assert.match(calls[1].body, /name="image"; filename="reference.png"/);
  assert.match(calls[1].body, /name="output_compression"\r\n\r\n72/);
  assert.doesNotMatch(calls[1].body, /name="size"/);
  assert.doesNotMatch(calls[1].body, /name="(?:stream|partial_images)"/);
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
