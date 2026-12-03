import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SessionStore, sessionStorePath } from '../src/session-store.mjs';

test('persists aliases, lineage, timestamps, and cumulative usage across writers', async t => {
  const workdir = await mkdtemp(join(tmpdir(), 'ccg-store-'));
  t.after(() => rm(workdir, { force: true, recursive: true }));
  const path = sessionStorePath({ workdir });
  assert.equal(path, join(workdir, '.ccg', 'codex-sessions.json'));
  assert.equal(sessionStorePath({ workdir: '/', store: 'local.json' }), join(process.cwd(), 'local.json'));
  const store = new SessionStore(path);
  const freshStore = new SessionStore(path);
  const parent = randomUUID();
  const sessionId = randomUUID();
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.resolve(parent.toUpperCase()), parent);
  assert.equal(await store.show('missing'), null);

  const info = { sessionId, model: 'model-a', effort: 'high', role: 'builder', workdir, turns: 1 };
  await store.record({ ...info, alias: 'branch', parentSessionId: parent, usage: { input_tokens: 2 } });
  const created = (await freshStore.show('branch')).createdAt;
  await Promise.all([
    store.record({ ...info, alias: '__proto__', usage: { input_tokens: 4 } }),
    freshStore.record({ ...info, usage: { output_tokens: 3, reasoning_output_tokens: 1 } }),
  ]);

  assert.equal(await freshStore.resolve('__proto__'), sessionId);
  assert.equal(await freshStore.resolve('toString'), null);
  const [saved] = await freshStore.list();
  assert.deepEqual(saved, {
    sessionId, parentSessionId: parent, aliases: ['branch', '__proto__'],
    model: 'model-a', effort: 'high', role: 'builder', workdir,
    createdAt: created, updatedAt: saved.updatedAt, turns: 3,
    usage: { input_tokens: 6, cached_input_tokens: 0, output_tokens: 3, reasoning_output_tokens: 1 },
  });
  assert.ok(Date.parse(saved.updatedAt) >= Date.parse(created));
  assert.deepEqual(await freshStore.show(sessionId), saved);
  assert.deepEqual(await readdir(join(workdir, '.ccg')), ['codex-sessions.json']);

  await store.clear();
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { sessions: {}, aliases: {} });
  assert.equal(await freshStore.resolve('branch'), null);

  await writeFile(path, '{');
  await assert.rejects(store.record(info), SyntaxError);
  assert.equal(await readFile(path, 'utf8'), '{');
  assert.deepEqual(await readdir(join(workdir, '.ccg')), ['codex-sessions.json']);
});
