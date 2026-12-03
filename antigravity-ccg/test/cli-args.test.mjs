import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodexExecArgs, parseCliArgs } from '../src/cli-args.mjs';

test('defaults and exact run argv', () => {
  const opts = parseCliArgs(['run', 'read', 'this'], {});
  assert.equal(opts.prompt, 'read this');
  assert.equal(opts.proxy, 'http://127.0.0.1:7890');
  assert.equal(opts.timeout, 1800);
  assert.equal(opts.idleTimeout, 300);
  assert.deepEqual(buildCodexExecArgs(opts), [
    'exec', '--skip-git-repo-check', '--json', '-m', 'gpt-6.2-sol',
    '-c', 'model_reasoning_effort="high"', '-s', 'read-only', '-C', '.',
    '-c', 'mcp_servers={}', '-',
  ]);
});

test('short options, attached values, and workspace-write defaults', () => {
  const opts = parseCliArgs([
    'run', '-m', 'test-model', '-eultra', '-r', 'builder', '-C', 'work dir',
    '--write', '--worktree', '--with-mcp', '--alias=build', '--store', 'store.json',
    '--proxy=none', '--timeout', '90', '--idle-timeout=.25', '-p', 'literal prompt', '--pretty',
  ]);
  assert.equal(opts.role, 'builder');
  assert.equal(opts.alias, 'build');
  assert.equal(opts.store, 'store.json');
  assert.equal(opts.proxy, 'none');
  assert.equal(opts.timeout, 90);
  assert.equal(opts.idleTimeout, 0.25);
  assert.equal(opts.prompt, 'literal prompt');
  assert.equal(opts.pretty, true);
  assert.deepEqual(buildCodexExecArgs(opts), [
    'exec', '--skip-git-repo-check', '--json', '-m', 'test-model',
    '-c', 'model_reasoning_effort="ultra"', '-s', 'workspace-write', '-C', 'work dir',
    '-c', 'approval_policy="never"', '--worktree', '-',
  ]);
});

test('resume and fork use subcommand config and put session before stdin', () => {
  const resume = parseCliArgs(['resume', 'previous', '--write', '--ask-approval', '-']);
  assert.equal(resume.prompt, '-');
  assert.deepEqual(buildCodexExecArgs(resume), [
    'exec', 'resume', '--skip-git-repo-check', '--json', '-m', 'gpt-6.2-sol',
    '-c', 'model_reasoning_effort="high"', '-c', 'sandbox_mode="workspace-write"',
    '-c', 'mcp_servers={}', 'previous', '-',
  ]);

  const fork = parseCliArgs(['fork', 'previous', '-s', 'workspace-write', '--bypass-approvals', '-C', 'other']);
  assert.equal(fork.prompt, '-');
  assert.deepEqual(buildCodexExecArgs(fork), [
    'exec', 'fork', '--skip-git-repo-check', '--json', '-m', 'gpt-6.2-sol',
    '-c', 'model_reasoning_effort="high"', '-c', 'sandbox_mode="workspace-write"',
    '--dangerously-bypass-approvals-and-sandbox', '-c', 'mcp_servers={}', 'previous', '-',
  ]);

  const readOnly = parseCliArgs(['run', '--write', '-s', 'read-only', '--bypass-approvals', '--', '--task']);
  assert.equal(readOnly.prompt, '--task');
  assert.equal(readOnly.sandbox, 'read-only');
  assert.ok(!buildCodexExecArgs(readOnly).includes('--dangerously-bypass-approvals-and-sandbox'));
});

test('proxy precedence and subcommand parsing', () => {
  const env = { CCG_CODEX_PROXY: 'ccg', HTTPS_PROXY: 'https', HTTP_PROXY: 'http' };
  assert.equal(parseCliArgs(['run'], env).proxy, 'ccg');
  delete env.CCG_CODEX_PROXY;
  assert.equal(parseCliArgs(['run'], env).proxy, 'https');
  delete env.HTTPS_PROXY;
  assert.equal(parseCliArgs(['run'], env).proxy, 'http');
  assert.equal(parseCliArgs(['run', '--proxy', 'none'], env).proxy, 'none');
  assert.equal(parseCliArgs(['parallel', '--write', 'dag.json']).file, 'dag.json');
  assert.equal(parseCliArgs(['parallel']).file, '-');
  assert.deepEqual(parseCliArgs(['sessions', 'show', 'alias']).positionals, ['show', 'alias']);
  assert.equal(parseCliArgs(['models']).command, 'models');
  for (const args of [[], ['help'], ['--help'], ['resume', '-h']]) {
    assert.equal(parseCliArgs(args).command, 'help');
  }
});

test('rejects invalid input', () => {
  for (const [args, error] of [
    [['launch'], /Unknown command/],
    [['run', '--unknown'], /Unknown option/],
    [['run', '-m'], /argument missing|requires an argument/i],
    [['run', '-e', 'highest'], /Invalid effort/],
    [['run', '-r', '../builder'], /Invalid role/],
    [['run', '-s', 'unlimited'], /Invalid sandbox/],
    [['resume'], /requires a session/],
    [['run', '--timeout', 'NaN'], /positive duration/],
    [['run', '--idle-timeout', '0'], /positive duration/],
    [['run', '--bypass-approvals', '--ask-approval'], /mutually exclusive/],
    [['run', 'positional', '-p', 'flag'], /Specify the prompt once/],
  ]) {
    assert.throws(() => parseCliArgs(args), error);
  }
});
