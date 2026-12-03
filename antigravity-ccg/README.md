# Antigravity CCG

A zero-dependency bridge that runs Codex CLI 0.173.0 from Antigravity. It routes each task to a model and reasoning effort, shares Codex sessions by alias or UUID, and runs dependency graphs with bounded concurrency.

## Start a session

Use Node.js 20 or later and a configured Codex CLI. Invoke `antigravity-ccg/bin/ccg-codex.mjs` directly from the repository, or run `npm link` from `antigravity-ccg/` to use the `ccg-codex` command. Role prompts come from the checkout’s `templates/prompts/codex/` directory. Set `CCG_CODEX_BIN` to override the executable.

```bash
ccg-codex models --pretty
ccg-codex run -C /path/to/project --role analyzer --alias analysis \
  --model gpt-6.2-sol --effort high 'Summarize the module boundaries.'
ccg-codex resume analysis -C /path/to/project -e xhigh \
  'Which interface should own the retry policy?'
printf '%s\n' 'Propose a second design.' | \
  ccg-codex fork analysis -C /path/to/project --role architect --alias alternative -
```

Use `-p`, a positional prompt, or stdin. A prompt of `-` or an omitted prompt reads stdin. Use `--` before a positional prompt that starts with a dash. The bridge always sends the resulting prompt to Codex over stdin.

| Option | Behavior |
| --- | --- |
| `-m, --model` | Defaults to `gpt-6.2-sol`. |
| `-e, --effort` | Accepts `low`, `medium`, `high`, `xhigh`, `max`, and `ultra`. Defaults to `high`. |
| `-r, --role` | Prepends the template for `analyzer`, `architect`, `builder`, `debugger`, `optimizer`, `reviewer`, or `tester`. |
| `-s, --sandbox` | Accepts `read-only` (default), `workspace-write`, and `danger-full-access`. `--write` selects `workspace-write`. |
| `--ask-approval` | Keeps Codex’s configured approval policy for `workspace-write`. The bridge defaults this mode to `approval_policy="never"`. |
| `--bypass-approvals` | With `workspace-write`, passes Codex’s `--dangerously-bypass-approvals-and-sandbox`, disabling approvals and sandboxing. |
| `-C, --workdir` | Sets the working directory. Defaults to the current directory. |
| `--worktree` | Requests a Codex-managed Git worktree. |
| `--with-mcp` | Lets Codex use its configured MCP servers. The bridge otherwise passes `mcp_servers={}`. |
| `--proxy` | Sets `HTTP_PROXY`, `HTTPS_PROXY`, `http_proxy`, and `https_proxy` for Codex. The default comes from `CCG_CODEX_PROXY`, `HTTPS_PROXY`, or `HTTP_PROXY` in that order, with `http://127.0.0.1:7890` as the fallback. `none` leaves inherited variables as they are. |
| `--timeout`, `--idle-timeout` | Limit total time (1,800 seconds by default) and time without stdout or stderr (300 seconds). On timeout the bridge terminates the Codex process tree. |
| `--pretty` | Prints a human-readable summary. |

`models` lists slugs and supported reasoning efforts from `~/.codex/models_cache.json`.

## Inspect sessions

```bash
ccg-codex sessions list -C /path/to/project
ccg-codex sessions show alternative -C /path/to/project --pretty
ccg-codex sessions clear -C /path/to/project
```

The default store is `<workdir>/.ccg/codex-sessions.json`. A relative `--store` path resolves from the directory where you invoked the bridge. Use the same store when looking up aliases from another directory. UUIDs can also identify sessions started outside the bridge. `resume` adds a turn to an existing session, while `fork` records a new session with its parent UUID. The store tracks completed turns, cumulative token usage, and the model, effort, role, and workdir used most recently. `sessions clear` clears bridge metadata and aliases. Codex keeps its own session history.

## Run a task graph

Save the graph to `tasks.json` and run `ccg-codex parallel -C /path/to/project tasks.json`. Use `-` or omit the filename to read the JSON from stdin.

```json
{
  "maxWorkers": 2,
  "tasks": [
    {
      "id": "inspect",
      "alias": "baseline",
      "role": "analyzer",
      "prompt": "Trace how the application starts."
    },
    {
      "id": "review",
      "mode": "fork",
      "session": "baseline",
      "alias": "review",
      "role": "reviewer",
      "effort": "xhigh",
      "dependencies": ["inspect"],
      "prompt": "Identify failure paths in the startup sequence."
    },
    {
      "id": "tests",
      "mode": "fork",
      "session": "baseline",
      "role": "tester",
      "dependencies": ["inspect"],
      "prompt": "Suggest integration tests for startup."
    }
  ]
}
```

Tasks require unique `id` values and a `prompt`. A task can set `mode` (`run` by default, `resume`, or `fork`), `session` (required for resume and fork), `alias`, `model`, `effort`, `role`, `sandbox`, `worktree`, `workdir`, and `dependencies` (an array of task IDs). Tasks inherit the command-line execution options and share the store selected by the command. Relative task workdirs resolve under the command’s `--workdir`.

Each wave finishes before the next starts. `maxWorkers` defaults to four. Unknown dependencies and cycles are rejected before any task launches. A failed task skips its dependents and independent branches continue. Add a dependency when several tasks resume the same session in sequence. Use forks when tasks need separate histories.

## Read results

`run`, `resume`, and `fork` print a JSON object with `ok`, `sessionId`, `lastMessage`, `message` (all assistant messages joined in order), `errors`, `usage`, `turns`, `exitCode`, `signal`, and `timeoutReason`. `parallel` prints `{ "ok": ..., "results": [...] }` in input order, with each task’s `id` and `status` (`completed`, `failed`, or `skipped`). Failed runs, failed graphs, and invalid commands exit with status 1. CLI errors such as invalid arguments go to stderr.

## Session store recovery

If a bridge process is forcibly stopped while updating the store and a later command reports that the store is locked, remove the reported `.lock` file once active bridge commands have exited.

## Test

```bash
node --test test/*.test.mjs
```
