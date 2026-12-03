import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCodex, runParallel } from '../src/runner.mjs';
import { SessionStore, sessionStorePath } from '../src/session-store.mjs';

const mock = fileURLToPath(new URL('./fixtures/mock-codex.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../bin/ccg-codex.mjs', import.meta.url));
process.env.CCG_CODEX_BIN = mock;

async function setup(t) {
  const workdir = await mkdtemp(join(tmpdir(), 'ccg-runner-'));
  t.after(() => rm(workdir, { force: true, recursive: true }));
  return { workdir, proxy: 'none', timeout: 10, idleTimeout: 5 };
}

test('passes a prefixed prompt, cwd, proxy, and exact routing into Codex; saves resume and fork', async t => {
  const opts = await setup(t);
  const role = 'architect';
  const proxy = 'http://proxy.invalid:8989';
  const prompt = 'Inspect café 🐈\nwith two lines';
  const initial = await runCodex({
    ...opts, workdir: relative(process.cwd(), opts.workdir),
    proxy, mode: 'run', alias: 'design', role, prompt,
    model: 'custom-model', effort: 'xhigh', sandbox: 'workspace-write',
  });
  assert.equal(initial.ok, true, initial.errors.join('\n'));
  const details = JSON.parse(initial.lastMessage);
  const template = await readFile(new URL('../../templates/prompts/codex/architect.md', import.meta.url), 'utf8');
  assert.equal(details.prompt, `${template.trimEnd()}\n\n${prompt}`);
  assert.equal(details.cwd, opts.workdir);
  assert.deepEqual(details.proxies, [proxy, proxy, proxy, proxy]);
  assert.deepEqual(details.args, [
    'exec', '--skip-git-repo-check', '--json', '-m', 'custom-model',
    '-c', 'model_reasoning_effort="xhigh"', '-s', 'workspace-write', '-C', opts.workdir,
    '-c', 'approval_policy="never"', '-c', 'mcp_servers={}', '-',
  ]);
  assert.equal(initial.message, `progress\n\n${initial.lastMessage}`);
  assert.deepEqual(initial.usage, {
    input_tokens: 12, cached_input_tokens: 3, output_tokens: 4, reasoning_output_tokens: 2,
  });

  const resumed = await runCodex({ ...opts, mode: 'resume', session: 'design', prompt: 'Add details' });
  const attached = JSON.parse(resumed.lastMessage);
  assert.equal(resumed.sessionId, initial.sessionId);
  assert.equal(attached.parent, initial.sessionId);
  assert.equal(attached.mode, 'resume');
  assert.deepEqual(attached.proxies,
    ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].map(key => process.env[key] ?? null));

  const forked = await runCodex({
    ...opts, mode: 'fork', session: 'design', alias: 'other-design', prompt: 'Write an alternative',
  });
  assert.equal(forked.ok, true);
  assert.notEqual(forked.sessionId, initial.sessionId);
  const store = new SessionStore(sessionStorePath(opts));
  assert.equal((await store.show('other-design')).parentSessionId, initial.sessionId);
  assert.equal((await store.show('design')).turns, 2);
  assert.equal((await store.show('design')).usage.input_tokens, 24);
});

test('reports turn failures, missing aliases, and executable errors', async t => {
  const opts = await setup(t);
  const failure = await runCodex({ ...opts, mode: 'run', prompt: 'fail', alias: 'failed' });
  assert.equal(failure.ok, false);
  assert.equal(failure.exitCode, 2);
  assert.deepEqual(failure.errors, ['mock failure']);
  const store = new SessionStore(sessionStorePath(opts));
  assert.equal((await store.show('failed')).turns, 0);

  await assert.rejects(runCodex({ ...opts, mode: 'resume', session: 'missing', prompt: 'Hi' }), /Unknown session alias/);
  const oldBin = process.env.CCG_CODEX_BIN;
  process.env.CCG_CODEX_BIN = join(opts.workdir, 'missing-binary');
  t.after(() => { process.env.CCG_CODEX_BIN = oldBin; });
  const missing = await runCodex({ ...opts, mode: 'run', prompt: 'Hi' });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join(''), /ENOENT/);
});

test('idle timeout terminates the process group and total timeout fires during output', async t => {
  const opts = await setup(t);
  const eventLog = join(opts.workdir, 'events.log');
  process.env.CCG_TEST_EVENTS = eventLog;
  t.after(() => { delete process.env.CCG_TEST_EVENTS; });

  const idle = await runCodex({
    ...opts, mode: 'run', prompt: 'silent tree', idleTimeout: 0.5,
  });
  assert.ok(idle.sessionId);
  assert.equal(idle.ok, false);
  assert.equal(idle.timeoutReason, 'idle');
  assert.match(idle.errors.at(-1), /idle timeout/);
  assert.doesNotMatch(await readFile(eventLog, 'utf8'), /descendant survived/);

  const total = await runCodex({
    ...opts, mode: 'run', prompt: 'chatty', timeout: 0.5, idleTimeout: 0.25,
  });
  assert.equal(total.ok, false);
  assert.equal(total.timeoutReason, 'total');
});

test('parallel waits for whole waves, bounds concurrency, and shares aliases across workdirs', async t => {
  const opts = await setup(t);
  const subdir = join(opts.workdir, 'worker');
  await mkdir(subdir);
  const eventLog = join(opts.workdir, 'events.log');
  process.env.CCG_TEST_EVENTS = eventLog;
  t.after(() => { delete process.env.CCG_TEST_EVENTS; });

  const tasks = [
    { id: 'fork', mode: 'fork', dependencies: ['resume'], session: 'scout', alias: 'forked', prompt: 'split' },
    { id: 'scout', alias: 'scout', prompt: 'slow scout', workdir: 'worker', model: 'scout-model', effort: 'low' },
    { id: 'slow', prompt: 'slow second' },
    { id: 'third', prompt: 'slow third' },
    { id: 'resume', mode: 'resume', dependencies: ['scout'], session: 'scout', prompt: 'continue' },
  ];
  const result = await runParallel({ tasks, maxWorkers: 2 }, opts);
  assert.equal(result.ok, true, JSON.stringify(result.results.map(item => item.errors)));
  assert.deepEqual(result.results.map(item => item.id), tasks.map(task => task.id));
  const [forked, scout, , , resumed] = result.results;
  assert.equal(JSON.parse(scout.lastMessage).cwd, subdir);
  assert.ok(JSON.parse(scout.lastMessage).args.includes('scout-model'));
  assert.equal(resumed.sessionId, scout.sessionId);
  assert.equal((await new SessionStore(sessionStorePath(opts)).show('forked')).sessionId, forked.sessionId);

  const events = (await readFile(eventLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  let active = 0;
  let peak = 0;
  for (const { phase } of events) {
    active += phase === 'start' ? 1 : -1;
    peak = Math.max(peak, active);
  }
  assert.equal(peak, 2);
  assert.deepEqual(events.slice(0, 6).map(event => event.prompt).sort(),
    ['slow scout', 'slow scout', 'slow second', 'slow second', 'slow third', 'slow third']);
  assert.deepEqual(events.slice(6).map(event => event.prompt), ['continue', 'continue', 'split', 'split']);
});

test('parallel rejects invalid DAGs before spawning tasks and skips failed dependencies', async t => {
  const opts = await setup(t);
  const eventLog = join(opts.workdir, 'events.log');
  process.env.CCG_TEST_EVENTS = eventLog;
  t.after(() => { delete process.env.CCG_TEST_EVENTS; });
  const root = { id: 'root', prompt: 'root' };
  const first = { id: 'first', dependencies: ['second'], prompt: 'first' };
  const second = { id: 'second', dependencies: ['first'], prompt: 'second' };
  await assert.rejects(runParallel({ tasks: [root, first, second] }, opts), /dependency cycle/);
  await assert.rejects(runParallel({ tasks: [root, first] }, opts), /unknown dependency: second/);
  await assert.rejects(runParallel({ tasks: [root, root] }, opts), /Duplicate task id/);
  await assert.rejects(runParallel({ tasks: [root], maxWorkers: 0 }, opts), /positive integer/);
  await assert.rejects(readFile(eventLog), { code: 'ENOENT' });

  const tasks = [
    { id: 'bad', prompt: 'fail' },
    { id: 'child', dependencies: ['bad'], prompt: 'child' },
    { id: 'other', dependencies: ['root'], prompt: 'independent branch' },
    root,
  ];
  const result = await runParallel({ tasks }, opts);
  assert.equal(result.ok, false);
  assert.deepEqual(result.results.map(item => item.status), ['failed', 'skipped', 'completed', 'completed']);
  assert.deepEqual(result.results[1].errors, ['Dependency bad failed']);
});

test('executable handles piped prompts, session commands, model cache, and parallel stdin', async t => {
  const { workdir } = await setup(t);
  const invoke = async (args, input = '', code = 0) => {
    const inputPath = join(workdir, 'stdin');
    const outputPath = join(workdir, 'stdout');
    const errorPath = join(workdir, 'stderr');
    await writeFile(inputPath, input);
    const stdin = await open(inputPath, 'r');
    const stdout = await open(outputPath, 'w');
    const stderr = await open(errorPath, 'w');
    try {
      const child = spawn(cli, args, {
        cwd: workdir, env: { ...process.env, HOME: workdir, USERPROFILE: workdir },
        stdio: [stdin.fd, stdout.fd, stderr.fd],
        timeout: 8000,
      });
      const [status] = await once(child, 'close');
      assert.equal(status, code, await readFile(errorPath, 'utf8'));
      return (await readFile(outputPath, 'utf8')).trim();
    } finally {
      await Promise.all([stdin.close(), stdout.close(), stderr.close()]);
    }
  };

  const direct = JSON.parse(await invoke(['run', '--proxy', 'none', '--alias', 'incoming', '-'], 'stdin prompt\n'));
  assert.equal(JSON.parse(direct.lastMessage).prompt, 'stdin prompt\n');
  const listed = JSON.parse(await invoke(['sessions', 'list']));
  assert.equal(listed[0].sessionId, direct.sessionId);
  assert.match(await invoke(['sessions', 'show', 'incoming', '--pretty']), /incoming.*gpt-6\.2-sol/);
  const parallel = await invoke(['parallel', '--proxy', 'none', '--pretty'], JSON.stringify({
    tasks: [{ id: 'child', mode: 'fork', session: 'incoming', prompt: 'separate' }],
  }));
  assert.match(parallel, /^child completed /);
  await mkdir(join(workdir, '.codex'));
  await writeFile(join(workdir, '.codex/models_cache.json'), JSON.stringify({
    models: [{ slug: 'test-model', supported_reasoning_levels: [{ effort: 'high' }, { effort: 'ultra' }] }],
  }));
  assert.deepEqual(JSON.parse(await invoke(['models'])), [{ slug: 'test-model', efforts: ['high', 'ultra'] }]);
  assert.equal(await invoke(['models', '--pretty']), 'test-model  high, ultra');
  assert.ok(JSON.parse(await invoke(['sessions', 'clear'])).ok);
  assert.deepEqual(JSON.parse(await invoke(['sessions'])), []);
  assert.equal(JSON.parse(await invoke(['run', '--proxy', 'none', '-p', 'fail'], undefined, 1)).ok, false);
  assert.match(await invoke(['help']), /ccg-codex fork/);
});
