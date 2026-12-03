#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseCliArgs } from '../src/cli-args.mjs';
import { runCodex, runParallel } from '../src/runner.mjs';
import { SessionStore, sessionStorePath } from '../src/session-store.mjs';

const help = `Usage
  ccg-codex run [options] [prompt|-]
  ccg-codex resume <uuid|alias> [options] [prompt|-]
  ccg-codex fork <uuid|alias> [options] [prompt|-]
  ccg-codex parallel [options] [file.json|-]
  ccg-codex sessions [list|show <uuid|alias>|clear] [-C dir] [--store path]
  ccg-codex models [--pretty]
  ccg-codex help

Execution options
  -m, --model <slug>         Default gpt-6.2-sol
  -e, --effort <level>       low, medium, high, xhigh, max, ultra (default high)
  -r, --role <role>          analyzer, architect, builder, debugger, optimizer, reviewer, tester
  -s, --sandbox <mode>       read-only (default), workspace-write, danger-full-access
      --write                Alias for --sandbox workspace-write
      --ask-approval         Keep Codex's approval setting for workspace-write
      --bypass-approvals     Disable approvals and sandboxing for workspace-write
  -C, --workdir <dir>        Default current directory
      --worktree             Use a Codex-managed Git worktree
      --with-mcp             Use configured MCP servers
      --proxy <url|none>     Override proxy selection or keep the inherited environment
      --alias <name>         Save a session alias (parallel takes aliases from task JSON)
      --store <path>         Default <workdir>/.ccg/codex-sessions.json
      --timeout <sec>        Default 1800
      --idle-timeout <sec>   Default 300
  -p, --prompt <text>        Supply the prompt (run, resume, fork)
      --pretty               Print human-readable output instead of JSON
  -h, --help                 Print this help
`;

async function readStdin() {
  if (process.stdin.isTTY) throw new Error('Pipe input or supply it as an argument');
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

function output(result, pretty, summary) {
  console.log(pretty ? summary(result) : JSON.stringify(result));
  if (result?.ok === false) process.exitCode = 1;
}

function describeRun(result) {
  const status = result.status ?? (result.ok ? 'completed' : 'failed');
  const title = [result.id, status, result.sessionId].filter(Boolean).join(' ');
  return [title, result.message, ...result.errors].filter(Boolean).join('\n');
}

function describeSession(session) {
  return [
    session.sessionId,
    session.aliases.length ? `(${session.aliases.join(', ')})` : '',
    `${session.model} / ${session.effort}`,
    `turns ${session.turns}`,
    session.workdir,
  ].filter(Boolean).join('  ');
}

async function sessions(opts) {
  const [action = 'list', ref, ...extra] = opts.positionals;
  const store = new SessionStore(sessionStorePath(opts));
  if (extra.length || (action === 'show') !== (ref !== undefined)) {
    throw new Error('Usage: ccg-codex sessions [list|show <uuid|alias>|clear]');
  }

  switch (action) {
    case 'list':
      output(await store.list(), opts.pretty, items => items.map(describeSession).join('\n') || 'No sessions');
      break;
    case 'show': {
      const session = await store.show(ref);
      if (!session) throw new Error(`Session not found: ${ref}`);
      output(session, opts.pretty, item => [
        describeSession(item),
        `Role ${item.role ?? 'none'}`,
        `Parent ${item.parentSessionId ?? 'none'}`,
        `Created ${item.createdAt}`,
        `Updated ${item.updatedAt}`,
        `Usage ${JSON.stringify(item.usage)}`,
      ].join('\n'));
      break;
    }
    case 'clear':
      await store.clear();
      output({ ok: true }, opts.pretty, () => 'Session store cleared');
      break;
    default:
      throw new Error(`Unknown sessions action: ${action}`);
  }
}

async function models(opts) {
  if (opts.positionals.length) throw new Error('Usage: ccg-codex models [--pretty]');
  const path = join(homedir(), '.codex', 'models_cache.json');
  const cache = JSON.parse(await readFile(path, 'utf8'));
  const items = cache.models.map(model => ({
    slug: model.slug,
    efforts: (model.supported_reasoning_levels ?? []).map(level => level.effort),
  }));
  output(items, opts.pretty, entries => entries.map(({ slug, efforts }) =>
    [slug, efforts.join(', ')].filter(Boolean).join('  ')).join('\n') || 'No cached models');
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  switch (opts.command) {
    case 'help':
      console.log(help.trimEnd());
      break;
    case 'models':
      await models(opts);
      break;
    case 'sessions':
      await sessions(opts);
      break;
    case 'parallel': {
      const source = opts.file === '-' ? await readStdin() : await readFile(opts.file, 'utf8');
      output(await runParallel(JSON.parse(source), opts), opts.pretty, result =>
        result.results.map(describeRun).join('\n\n') || 'No tasks');
      break;
    }
    default: {
      const prompt = opts.prompt === '-' ? await readStdin() : opts.prompt;
      output(await runCodex({ ...opts, prompt }), opts.pretty, describeRun);
    }
  }
}

main().catch(error => {
  console.error(`ccg-codex: ${error.message}`);
  process.exitCode = 1;
});
