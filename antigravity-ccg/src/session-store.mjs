import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { addUsage } from './parser.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const emptyStore = () => ({ sessions: {}, aliases: {} });

export function sessionStorePath({ workdir = '.', store } = {}) {
  return store === undefined ? resolve(workdir, '.ccg/codex-sessions.json') : resolve(store);
}

export class SessionStore {
  constructor(path) {
    this.path = resolve(path);
  }

  async read() {
    try {
      return JSON.parse(await readFile(this.path, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return emptyStore();
      throw error;
    }
  }

  async update(change) {
    await mkdir(dirname(this.path), { recursive: true });
    const lockPath = `${this.path}.lock`;
    const deadline = Date.now() + 5000;
    let lock;
    while (!lock) {
      try {
        lock = await open(lockPath, 'wx');
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (Date.now() >= deadline) throw new Error(`Session store is locked: ${lockPath}`);
        await sleep(15);
      }
    }

    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      const state = await this.read();
      change(state);
      await writeFile(temporary, JSON.stringify(state, null, 2) + '\n');
      await rename(temporary, this.path);
    } finally {
      await lock.close();
      await rm(lockPath);
      await rm(temporary, { force: true });
    }
  }

  async resolve(ref) {
    if (uuid.test(ref)) return ref.toLowerCase();
    const { aliases } = await this.read();
    return Object.hasOwn(aliases, ref) ? aliases[ref] : null;
  }

  async list() {
    const { sessions, aliases } = await this.read();
    const names = new Map();
    for (const [alias, id] of Object.entries(aliases)) {
      if (!names.has(id)) names.set(id, []);
      names.get(id).push(alias);
    }
    return Object.values(sessions)
      .map(session => ({ ...session, aliases: names.get(session.sessionId) ?? [] }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async show(ref) {
    return (await this.list()).find(session =>
      uuid.test(ref) ? session.sessionId === ref.toLowerCase() : session.aliases.includes(ref)) ?? null;
  }

  async record({ sessionId, alias, parentSessionId, model, effort, role, workdir, usage, turns }) {
    sessionId = sessionId.toLowerCase();
    await this.update(state => {
      const existing = Object.hasOwn(state.sessions, sessionId) ? state.sessions[sessionId] : undefined;
      const now = new Date().toISOString();
      const session = {
        sessionId,
        parentSessionId: parentSessionId ?? existing?.parentSessionId ?? null,
        model,
        effort,
        role: role ?? null,
        workdir,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        usage: addUsage(existing?.usage, usage),
        turns: (existing?.turns ?? 0) + turns,
      };
      state.sessions = { ...state.sessions, [sessionId]: session };
      if (alias) state.aliases = { ...state.aliases, [alias]: sessionId };
    });
  }

  async clear() {
    await this.update(state => Object.assign(state, emptyStore()));
  }
}
