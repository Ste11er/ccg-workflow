---
name: ccg-codex
description: Orchestrate OpenAI Codex CLI via the local antigravity-ccg bridge (ccg-codex.mjs) with task-complexity model/reasoning routing, SESSION_ID context sharing (resume/fork), parallel DAG waves, and proxy support. Use whenever delegating coding, analysis, debugging, or review subtasks to Codex.
---

# CCG-Codex Orchestrator

Use `/home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs` as the bridge when Antigravity orchestrates Codex.

## 1. Division of Labor (Save Quota & Prevent Drift)

1. **Antigravity leads and scopes first**: Read relevant files locally (`rg`, `read_file`) to identify exact file paths, line ranges, interfaces, and constraints *before* calling Codex. Never send vague repo-wide prompts that force high-effort Codex models to burn tokens wandering.
2. **Route by complexity**:
   - **Default primary (`gpt-6.2-sol`)**:
     - Architecture, root-cause debugging, tricky refactors, code review → `-m gpt-6.2-sol -e high`
     - Scoped implementation, boilerplate, unit tests, small follow-ups → `-m gpt-6.2-sol -e medium` or `-e low`
   - **Lightweight isolated tasks** (when parent prompt-cache sharing isn't needed): `-m gpt-6-luna` or `-m gpt-reserve`.
   - **Complex escalation (`gpt-6.2-astra`)**: For deeply coupled multi-module design or hard concurrency/state-machine bugs where `gpt-6.2-sol` (`high`) is insufficient, explain why and ask the user before invoking `-m gpt-6.2-astra -e high`.
3. **Antigravity verifies last**: Always inspect Codex's output/diff (`git diff`) and run local tests yourself before reporting completion.

## 2. Context Reuse & Quota Rules

- **Same task, sequential steps → `resume`**: Continue the same `gpt-6.2-sol` session via `resume <alias|uuid>` (varying `-e low|medium|high` per step) to preserve both conversation continuity and server-side prompt caching.
- **Same task, parallel subtasks → `fork` or `parallel`**: Fork from an analysis/architecture session so parallel workers share the initial context without polluting each other.
- **New unrelated task → fresh `run`**: Start a new session with `--alias <name>` rather than dragging old conversation history across unrelated tasks.
- **Keep MCP disabled by default**: Leave `--with-mcp` off (default `-c mcp_servers={}`) unless Codex specifically needs configured MCP tools.
- **Safety by default**: Keep `--sandbox read-only` (default) for analysis/review; pass `--write` (`workspace-write`) and optionally `--worktree` only when Codex should edit files.
- **Proxy**: Defaults to `http://127.0.0.1:7890` (`CCG_CODEX_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY` override; `--proxy none` disables).

## 3. Quick Command Reference

```bash
# Check cached models & supported reasoning levels
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs models --pretty

# 1) Initial high-effort analysis (read-only) with named alias
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs run \
  -C /path/to/repo --role analyzer -m gpt-6.2-sol -e high --alias task-plan - <<'EOF'
<scoped context + exact file paths + question>
EOF

# 2) Continue same session at lower effort to implement edits
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs resume task-plan \
  -C /path/to/repo --role builder -m gpt-6.2-sol -e medium --write - <<'EOF'
Implement step 1 from the plan in <exact files>. Run <test command>.
EOF

# 3) Fork context for an independent parallel review or subtask
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs fork task-plan \
  -C /path/to/repo --role reviewer -m gpt-6.2-sol -e high --alias task-review - <<'EOF'
Review the changes in <files> against the plan.
EOF

# 4) Inspect saved sessions, aliases, and cumulative token usage
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs sessions list --pretty -C /path/to/repo
```

## 4. Parallel DAG Waves

Pass JSON via stdin to `parallel` to run waves with bounded concurrency and cross-wave alias handoff:

```bash
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs parallel -C /path/to/repo - <<'EOF'
{
  "maxWorkers": 3,
  "tasks": [
    {
      "id": "plan",
      "mode": "run",
      "alias": "feature-plan",
      "role": "architect",
      "model": "gpt-6.2-sol",
      "effort": "high",
      "prompt": "Design module X in src/x.ts."
    },
    {
      "id": "impl-a",
      "mode": "fork",
      "session": "feature-plan",
      "dependencies": ["plan"],
      "role": "builder",
      "model": "gpt-6.2-sol",
      "effort": "medium",
      "sandbox": "workspace-write",
      "prompt": "Implement part A only."
    },
    {
      "id": "impl-b",
      "mode": "fork",
      "session": "feature-plan",
      "dependencies": ["plan"],
      "role": "builder",
      "model": "gpt-6.2-sol",
      "effort": "low",
      "sandbox": "workspace-write",
      "prompt": "Add unit tests in test/x.test.ts."
    }
  ]
}
EOF
```

## 5. Sandbox Execution Note

When running inside a network-isolated tool sandbox, keep local file/test checks sandboxed and run only `ccg-codex.mjs` invocations with `BypassSandbox: true` so Codex can reach the proxy (`127.0.0.1:7890`) and upstream API.
