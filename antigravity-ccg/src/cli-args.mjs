import { parseArgs } from 'node:util';

export const executionModes = ['run', 'resume', 'fork'];
const commands = [...executionModes, 'parallel', 'sessions', 'models', 'help'];
const efforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const roles = ['analyzer', 'architect', 'builder', 'debugger', 'optimizer', 'reviewer', 'tester'];
const sandboxes = ['read-only', 'workspace-write', 'danger-full-access'];

const displayOptions = {
  pretty: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};
const storeOptions = {
  ...displayOptions,
  workdir: { type: 'string', short: 'C' },
  store: { type: 'string' },
};
const executionOptions = {
  ...storeOptions,
  model: { type: 'string', short: 'm' },
  effort: { type: 'string', short: 'e' },
  role: { type: 'string', short: 'r' },
  sandbox: { type: 'string', short: 's' },
  write: { type: 'boolean' },
  'bypass-approvals': { type: 'boolean' },
  'ask-approval': { type: 'boolean' },
  worktree: { type: 'boolean' },
  'with-mcp': { type: 'boolean' },
  proxy: { type: 'string' },
  timeout: { type: 'string' },
  'idle-timeout': { type: 'string' },
};

function seconds(value, flag) {
  const duration = Number(value);
  if (!(duration >= 0.001 && duration * 1000 <= 2_147_483_647)) {
    throw new Error(`--${flag} must be a positive duration in seconds supported by Node timers`);
  }
  return duration;
}

export function executionDefaults(env = process.env) {
  return {
    model: 'gpt-6.2-sol',
    effort: 'high',
    sandbox: 'read-only',
    workdir: '.',
    withMcp: false,
    proxy: env.CCG_CODEX_PROXY || env.HTTPS_PROXY || env.HTTP_PROXY || 'http://127.0.0.1:7890',
    timeout: 1800,
    idleTimeout: 300,
  };
}

export function normalizeExecutionOpts(input, env = process.env) {
  const opts = { ...executionDefaults(env), ...input };
  if (!executionModes.includes(opts.mode)) throw new Error(`Unknown execution mode: ${opts.mode}`);
  if (!efforts.includes(opts.effort)) throw new Error(`Invalid effort: ${opts.effort}`);
  if (opts.role !== undefined && !roles.includes(opts.role)) throw new Error(`Invalid role: ${opts.role}`);
  if (!sandboxes.includes(opts.sandbox)) throw new Error(`Invalid sandbox: ${opts.sandbox}`);
  if (opts.bypassApprovals && opts.askApproval) {
    throw new Error('--bypass-approvals and --ask-approval are mutually exclusive');
  }
  if (opts.mode !== 'run' && (typeof opts.session !== 'string' || !opts.session.trim())) {
    throw new Error(`${opts.mode} requires a session UUID or alias`);
  }
  return {
    ...opts,
    timeout: seconds(opts.timeout, 'timeout'),
    idleTimeout: seconds(opts.idleTimeout, 'idle-timeout'),
  };
}

export function parseCliArgs(argv, env = process.env) {
  const [command = 'help', ...args] = argv;
  if (['--help', '-h'].includes(command)) return { command: 'help' };
  if (!commands.includes(command)) throw new Error(`Unknown command: ${command}`);

  const execution = executionModes.includes(command);
  let options = displayOptions;
  if (command === 'sessions') options = storeOptions;
  if (command === 'parallel') options = executionOptions;
  if (execution) options = { ...executionOptions, alias: { type: 'string' }, prompt: { type: 'string', short: 'p' } };

  const { values, positionals, tokens } = parseArgs({ args, options, allowPositionals: true, tokens: true });
  if (values.help || command === 'help') return { command: 'help' };
  if (!execution && command !== 'parallel') {
    return { command, ...values, positionals };
  }

  const { write, 'ask-approval': askApproval, 'bypass-approvals': bypassApprovals,
    'idle-timeout': idleTimeout, 'with-mcp': withMcp, ...flags } = values;
  const input = { command, mode: execution ? command : 'run', ...flags };
  if (write && tokens.findLast(token => ['sandbox', 'write'].includes(token.name)).name === 'write') {
    input.sandbox = 'workspace-write';
  }
  if (idleTimeout !== undefined) input.idleTimeout = idleTimeout;
  if (withMcp !== undefined) input.withMcp = withMcp;
  input.askApproval = askApproval;
  input.bypassApprovals = bypassApprovals;
  if (command === 'parallel') {
    if (positionals.length > 1) throw new Error('parallel accepts one JSON file or - for stdin');
    return { ...normalizeExecutionOpts(input, env), file: positionals[0] ?? '-' };
  }

  if (command !== 'run') input.session = positionals.shift();
  if (input.prompt !== undefined && positionals.length) throw new Error('Specify the prompt once');
  input.prompt ??= positionals.length ? positionals.join(' ') : '-';
  return normalizeExecutionOpts(input, env);
}

export function buildCodexExecArgs(input) {
  const opts = normalizeExecutionOpts(input);
  const args = ['exec'];
  if (opts.mode !== 'run') args.push(opts.mode);
  args.push('--skip-git-repo-check', '--json', '-m', opts.model,
    '-c', `model_reasoning_effort="${opts.effort}"`);

  if (opts.mode === 'run') args.push('-s', opts.sandbox, '-C', opts.workdir);
  else args.push('-c', `sandbox_mode="${opts.sandbox}"`);

  if (opts.sandbox === 'workspace-write') {
    if (opts.bypassApprovals) args.push('--dangerously-bypass-approvals-and-sandbox');
    else if (!opts.askApproval) args.push('-c', 'approval_policy="never"');
  }

  if (opts.worktree) args.push('--worktree');
  if (!opts.withMcp) args.push('-c', 'mcp_servers={}');
  if (opts.mode !== 'run') args.push(opts.session);
  return [...args, '-'];
}
