import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { checkForUpdate, isNewerVersion } from '../desktop/updates.mjs';

test('发行清单、应用和依赖锁使用同一个正式版本号', async () => {
  const [manifest, app, lock] = await Promise.all(['version.json', 'package.json', 'package-lock.json'].map(
    async name => JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), 'utf8')),
  ));
  assert.equal(manifest.version, app.version);
  assert.equal(lock.version, app.version);
  assert.equal(lock.packages[''].version, app.version);
  assert.ok(isNewerVersion(manifest.version, '0.0.0'));
  assert.ok(Array.isArray(manifest.notes));
  assert.ok(manifest.notes.every(note => typeof note === 'string' && note.trim()));
});

test('按主版本、次版本、修订号的数值比较正式版', () => {
  assert.ok(isNewerVersion('1.3.10', '1.3.9'));
  assert.ok(isNewerVersion('1.10.0', '1.9.99'));
  assert.ok(isNewerVersion('2.0.0', '1.99.99'));
  for (const version of ['1.3.0', '1.2.99', '0.10.0', '1.4', '1.4.0-rc.1', '01.4.0', '2.0.0/extra', null, 4]) {
    assert.equal(isNewerVersion(version, '1.3.0'), false);
  }
});

test('更新检查只读取发行清单，安装地址由项目和已校验的版本生成', async () => {
  const calls = [];
  const result = await checkForUpdate('1.3.0', async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({
      version: '1.4.0', notes: ['新版说明', 42, ''], downloadUrl: 'https://example.org/setup.exe',
    });
  });
  assert.deepEqual(calls, ['https://github.com/kiko923/lumaframe/releases/latest/download/version.json']);
  assert.deepEqual(result, {
    currentVersion: '1.3.0', version: '1.4.0', notes: ['新版说明'],
    downloadUrl: 'https://github.com/kiko923/lumaframe/releases/download/v1.4.0/LumaFrame-1.4.0-Windows-x64-Setup.exe',
  });
});

test('同版、旧版、清单无效、离线及超时均跳过更新提示', async () => {
  for (const request of [
    () => Response.json({ version: '1.3.0' }),
    () => Response.json({ version: '1.2.9' }),
    () => Response.json({ version: '2.0.0' }, { status: 404 }),
    () => new Response('invalid'),
    () => Response.json(null),
    () => { throw new TypeError('offline'); },
    () => { throw new DOMException('timeout', 'TimeoutError'); },
  ]) {
    assert.equal(await checkForUpdate('1.3.0', request), null);
  }
});
