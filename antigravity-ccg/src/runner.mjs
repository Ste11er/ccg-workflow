import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { buildCodexExecArgs, normalizeExecutionOpts } from './cli-args.mjs';
import { createCodexParser } from './parser.mjs';
import { SessionStore, sessionStorePath } from './session-store.mjs';

const proxyKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'];
const canKillGroup = process.platform !== 'win32';

function killTree(child) {
  if (!child.pid) return;
  if (!canKillGroup) {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    killer.on('error', () => child.kill('SIGKILL'));
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function execute(args, opts, prompt) {
  const env = { ...process.env };
  if (opts.proxy !== 'none') {
    for (const key of proxyKeys) env[key] = opts.proxy;
  }

  const parser = createCodexParser();
  return new Promise(resolveResult => {
    const child = spawn(env.CCG_CODEX_BIN || 'codex', args, {
      cwd: opts.workdir,
      env,
      detached: canKillGroup,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stderr = '';
    let timeoutReason = null;
    let processError;
    let idleTimer;
    function timeOut(reason) {
      if (timeoutReason) return;
      timeoutReason = reason;
      killTree(child);
    }
    function resetIdle() {
      clearTimeout(idleTimer);
      if (!timeoutReason) idleTimer = setTimeout(() => timeOut('idle'), opts.idleTimeout * 1000);
    }

    const totalTimer = setTimeout(() => timeOut('total'), opts.timeout * 1000);
    resetIdle();
    child.stdout.on('data', resetIdle);
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', parser.push);
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr += chunk;
      resetIdle();
    });
    child.on('error', error => { processError = error; });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') processError = error;
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(totalTimer);
      clearTimeout(idleTimer);
      const { turnFailed, ...result } = parser.result();
      const { errors, turns } = result;
      if (timeoutReason) errors.push(`Codex exceeded its ${timeoutReason} timeout`);
      if (processError) errors.push(processError.message);
      const ok = exitCode === 0 && !timeoutReason && !processError && !turnFailed && turns > 0;
      if (!ok && !errors.length) {
        errors.push(stderr.trim() || (exitCode === 0
          ? 'Codex exited without a completed turn'
          : `Codex exited with ${signal ?? `code ${exitCode}`}`));
      }
      resolveResult({ ...result, ok, exitCode, signal, timeoutReason });
    });
    child.stdin.end(prompt, 'utf8');
  });
}

export async function runCodex(input) {
  const opts = normalizeExecutionOpts(input);
  if (typeof opts.prompt !== 'string' || !opts.prompt.trim()) {
    throw new Error(`${opts.mode} requires a prompt`);
  }
  opts.workdir = resolve(opts.workdir);
  const store = new SessionStore(sessionStorePath(opts));
  if (opts.mode !== 'run') {
    const sessionId = await store.resolve(opts.session);
    if (!sessionId) throw new Error(`Unknown session alias: ${opts.session}`);
    opts.session = sessionId;
  }

  let prompt = opts.prompt;
  if (opts.role) {
    const template = new URL(`../../templates/prompts/codex/${opts.role}.md`, import.meta.url);
    prompt = `${(await readFile(template, 'utf8')).trimEnd()}\n\n${prompt}`;
  }

  const result = await execute(buildCodexExecArgs(opts), opts, prompt);
  if (result.sessionId) {
    const parentSessionId = opts.mode === 'fork' ? opts.session : undefined;
    await store.record({ ...opts, ...result, parentSessionId });
  }
  return result;
}

function topologicalWaves(tasks) {
  const remaining = new Map();
  const dependents = new Map();
  for (const task of tasks) {
    if (typeof task?.id !== 'string' || !task.id.trim()) throw new Error('Every task requires an id');
    if (remaining.has(task.id)) throw new Error(`Duplicate task id: ${task.id}`);
    const dependencies = task.dependencies ?? [];
    if (!Array.isArray(dependencies)) throw new Error(`Task ${task.id} dependencies must be an array`);
    remaining.set(task.id, new Set(dependencies).size);
    dependents.set(task.id, []);
  }

  let wave = [];
  for (const task of tasks) {
    if (remaining.get(task.id) === 0) wave.push(task);
    for (const id of new Set(task.dependencies)) {
      if (!dependents.has(id)) throw new Error(`Task ${task.id} has unknown dependency: ${id}`);
      dependents.get(id).push(task);
    }
  }

  const waves = [];
  let scheduled = 0;
  while (wave.length) {
    waves.push(wave);
    scheduled += wave.length;
    const next = [];
    for (const task of wave) {
      for (const dependent of dependents.get(task.id)) {
        const pending = remaining.get(dependent.id) - 1;
        remaining.set(dependent.id, pending);
        if (pending === 0) next.push(dependent);
      }
    }
    wave = next;
  }
  if (scheduled !== tasks.length) throw new Error('Task graph contains a dependency cycle');
  return waves;
}

export async function runParallel(config, globalOpts = {}) {
  if (!Array.isArray(config?.tasks)) throw new Error('Parallel config requires a tasks array');
  const maxWorkers = config.maxWorkers ?? 4;
  if (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1) {
    throw new Error('maxWorkers must be a positive integer');
  }

  const waves = topologicalWaves(config.tasks);
  const workdir = resolve(globalOpts.workdir ?? '.');
  const store = sessionStorePath({ ...globalOpts, workdir });
  const results = new Map();
  async function runTask(task) {
    const failedDependency = task.dependencies?.find(id => !results.get(id).ok);
    if (failedDependency !== undefined) {
      results.set(task.id, {
        id: task.id, status: 'skipped', ok: false, errors: [`Dependency ${failedDependency} failed`],
      });
      return;
    }
    try {
      const result = await runCodex({
        ...globalOpts,
        ...task,
        mode: task.mode ?? 'run',
        workdir: resolve(workdir, task.workdir ?? '.'),
        store,
      });
      results.set(task.id, { id: task.id, status: result.ok ? 'completed' : 'failed', ...result });
    } catch (error) {
      results.set(task.id, { id: task.id, status: 'failed', ok: false, errors: [error.message] });
    }
  }

  for (const wave of waves) {
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(maxWorkers, wave.length) }, async () => {
      while (index < wave.length) await runTask(wave[index++]);
    }));
  }
  const ordered = config.tasks.map(task => results.get(task.id));
  return { ok: ordered.every(task => task.ok), results: ordered };
}
