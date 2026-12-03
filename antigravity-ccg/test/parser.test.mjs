import assert from 'node:assert/strict';
import test from 'node:test';
import { createCodexParser } from '../src/parser.mjs';

test('extracts thread ID, assistant messages, errors and usage from JSONL', () => {
  const parser = createCodexParser();
  const events = [
    { type: 'thread.started', thread_id: 'abc' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'first' } },
    { type: 'item.completed', item: { type: 'command_execution', text: 'ignore' } },
    { type: 'item.updated', item: { type: 'agent_message', text: 'partial' } },
    { type: 'item.completed', item: { type: 'agent_message', text: '最后' } },
    { type: 'error', message: 'Retrying' },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 5, output_tokens: 3 } },
    { type: 'turn.completed', usage: { input_tokens: 2, output_tokens: 4, reasoning_output_tokens: 3 } },
    { type: 'turn.failed', error: { message: 'Unavailable' } },
  ];
  for (const line of ['', '2026-12-02 WARN diagnostics', '{bad JSON', 'null', ...events.map(e => JSON.stringify(e))]) {
    parser.push(line);
  }
  assert.deepEqual(parser.result(), {
    sessionId: 'abc',
    lastMessage: '最后',
    message: 'first\n\n最后',
    errors: ['Retrying', 'Unavailable'],
    usage: { input_tokens: 12, cached_input_tokens: 5, output_tokens: 7, reasoning_output_tokens: 3 },
    turns: 2,
    turnFailed: true,
  });
});

test('missing usage and malformed item payloads are handled', () => {
  const parser = createCodexParser();
  parser.push('{"type":"item.completed","item":null}');
  parser.push('{"type":"turn.completed"}');
  assert.deepEqual(parser.result(), {
    sessionId: null, lastMessage: '', message: '', errors: [],
    usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 },
    turns: 1, turnFailed: false,
  });
});
