#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, writeSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const prompt = readFileSync(0, 'utf8');

const args = process.argv.slice(2);
const mode = ['resume', 'fork'].includes(args[1]) ? args[1] : 'run';
const parent = mode === 'run' ? null : args.at(-2);
const id = mode === 'resume' ? parent : randomUUID();
const event = value => writeSync(1, JSON.stringify(value) + '\n');
const log = phase => {
  if (process.env.CCG_TEST_EVENTS) {
    appendFileSync(process.env.CCG_TEST_EVENTS, JSON.stringify({ phase, prompt, id }) + '\n');
  }
};

log('start');
event({ type: 'thread.started', thread_id: id });
if (prompt === 'fail') {
  event({ type: 'turn.failed', error: { message: 'mock failure' } });
  process.exitCode = 2;
} else if (prompt === 'silent tree') {
  spawn(process.execPath, ['-e', `
    setTimeout(() => {
      require('node:fs').appendFileSync(process.env.CCG_TEST_EVENTS, 'descendant survived\\n');
    }, 2500);
  `], { stdio: 'inherit' });
  await sleep(2500);
} else if (prompt === 'chatty') {
  for (let index = 0; index < 50; index++) {
    writeSync(2, 'active\n');
    await sleep(15);
  }
} else {
  if (prompt.includes('slow')) await sleep(180);
  writeSync(1, 'non-JSON diagnostic\n');
  event({ type: 'item.completed', item: { type: 'agent_message', text: 'progress' } });
  const text = JSON.stringify({
    args, prompt, mode, parent, cwd: process.cwd(),
    proxies: ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].map(name => process.env[name]),
  });
  event({ type: 'item.completed', item: { type: 'agent_message', text } });
  writeSync(1, JSON.stringify({ type: 'turn.completed', usage: {
    input_tokens: 12, cached_input_tokens: 3, output_tokens: 4, reasoning_output_tokens: 2,
  } }));
}
log('end');
