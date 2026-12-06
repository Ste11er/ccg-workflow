---
name: ccg-codex
description: Orchestrate OpenAI Codex CLI via the local antigravity-ccg bridge (ccg-codex.mjs) with task-complexity model/reasoning routing, SESSION_ID context sharing (resume/fork), parallel DAG waves, and proxy support. Use whenever delegating coding, analysis, debugging, or review subtasks to Codex.
---

# CCG-Codex Orchestrator

Use `/home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs` as the bridge when Antigravity orchestrates Codex.

## 1. Division of Labor (Prevent Drift & Over-Defense)

1. **Antigravity leads; Codex reads and executes in scope**: Identify target directories, entrypoints, and applicable `AGENTS.md` constraints locally before calling Codex, then delegate module-level reading, analysis, implementation, and review directly to Codex within a bounded `In Scope` rather than pre-reading every file in Antigravity.
2. **Omit `--role` by default**: Do **not** pass `--role` unless you explicitly need `ccg-workflow`'s role template. Those templates inject backend-API/security checklists, 100-point rubrics, and multi-attempt validation loops that override `~/.codex/AGENTS.md` HERO scope limits and add strict web-style input guards. Without `--role`, Codex cleanly follows `~/.codex/AGENTS.md` and project `AGENTS.md`.
3. **Prompt Boundary & `Done When` Contract**: Every `run`, `resume`, `fork`, and `parallel` task prompt must explicitly include:
   - `Original Goal`: The user's real objective.
   - `In Scope`: Exact files/behavior to inspect or modify.
   - `Out of Scope`: Explicit exclusions (e.g., no unrelated refactors, no extra parameter guards/defenses, no smoke/hash scripts).
   - `Done When`: Concrete acceptance criteria and what evidence settles them.
   - For analysis/review, require Codex to tie each finding to a broken requirement, a supported failing scenario, and its consequence (up to 3 detailed findings, brief list if more qualify, or explicitly "None").
4. **Forbid unsolicited tests, hashes, and strict guards**:
   - Do **not** let Codex run test suites, smoke scripts, or hash/checksum checks on its own; specify at most the single minimal check needed, or verify locally in Antigravity instead.
   - For hardware/experiment code, explicitly forbid adding unrequested strict parameter checks, `assert`s, or exception-throwing guards that interrupt runs on minor noise or boundary transients.
5. **Route for thorough execution**:
   - **Default primary (`gpt-6.2-sol`)**:
     - Analysis, root-cause debugging, architecture, multi-file implementation, refactoring, and code review → `-m gpt-6.2-sol -e high` (use `-e xhigh` for deep diagnosis or architecture; drop to `-e medium` only for straightforward boilerplate or tiny follow-ups)
   - **Complex escalation (`gpt-6.2-astra`)**: Invoke `-m gpt-6.2-astra -e high` directly for deeply coupled multi-module design, subtle algorithmic/concurrency/state-machine bugs, or when `gpt-6.2-sol` stalls.
   - **Parallel exploration & independent review**: Prefer `parallel` waves for independent subtasks and `fork` after significant `--write` edits for an independent review pass.
   - **Lightweight isolated tasks** (only when fast isolated drafts suffice): `-m gpt-6-luna` or `-m gpt-reserve`.
6. **Antigravity Triage Gate & Final Verification**:
   - Treat Codex output strictly as **advisory**, never as new requirements.
   - Act only on findings that prevent `Done When` from being met or make the change unsafe to apply; discard tangential nitpicks and speculative hardening.
   - Always inspect Codex's output/diff (`git diff`) and run the minimal local check yourself. Once `Done When` is verified, close out immediately without expanding scope.

## 2. Context Reuse, Stop-Loss & Quota Rules

- **Same task, sequential steps → `resume`**: Continue the same `gpt-6.2-sol` session via `resume <alias|uuid>` (varying `-e low|medium|high` per step) to preserve conversation continuity and server-side prompt caching. Always restate `Done When` on `resume`.
- **`resume` stop-loss**: If a `resume` reply drifts into tangential details while `Done When` remains unmet, restate the unmet `Done When` criterion once. If the next reply still misses it, stop resuming that session—finish locally or start a fresh narrowed `run`.
- **Same task, parallel subtasks → `fork` or `parallel`**: Fork from an analysis/architecture session so parallel workers share the initial context without polluting each other.
- **New unrelated task → fresh `run`**: Start a new session with `--alias <name>` rather than dragging old conversation history across unrelated tasks.
- **Workspace root `-C`**: When working inside nested sub-repos that have their own `.git` root, either pass the parent workspace root to `-C` or inline the parent `AGENTS.md` continuity rules in the prompt so Codex still sees them.
- **Keep MCP disabled by default**: Leave `--with-mcp` off (default `-c mcp_servers={}`) unless Codex specifically needs configured MCP tools.
- **Safety by default**: Keep `--sandbox read-only` (default) for analysis/review; pass `--write` (`workspace-write`) and optionally `--worktree` only when Codex should edit files.
- **Proxy**: Defaults to `http://127.0.0.1:7890` (`CCG_CODEX_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY` override; `--proxy none` disables).

## 3. Quick Command Reference

```bash
# Check cached models & supported reasoning levels
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs models --pretty

# 1) Initial scoped analysis (read-only, no --role so AGENTS.md HERO rules apply)
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs run \
  -C /path/to/repo -m gpt-6.2-sol -e high --alias task-plan - <<'EOF'
Original Goal: <user goal>
In Scope: <module/files + question>
Out of Scope: <no extra refactors, no speculative guards, no test/hash runs>
Done When: <acceptance criteria + evidence; tie any finding to requirement + scenario + consequence (max 3 detailed)>
EOF

# 2) Continue same session to implement edits
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs resume task-plan \
  -C /path/to/repo -m gpt-6.2-sol -e high --write - <<'EOF'
Original Goal: <user goal>
In Scope: Implement step 1 in <target files>.
Out of Scope: Do not run test/smoke/hash scripts; do not add unrequested parameter guards.
Done When: <exact behavior updated cleanly in target files>
EOF

# 3) Fork context for an independent parallel review or subtask
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs fork task-plan \
  -C /path/to/repo -m gpt-6.2-sol -e high --alias task-review - <<'EOF'
Original Goal: <user goal>
In Scope: Review changes in <files> against Done When.
Out of Scope: Style nitpicks, speculative edge cases, extra validation.
Done When: Confirmed safe and meets Done When, or up to 3 requirement-linked blockers listed.
EOF

# 4) Inspect saved sessions, aliases, and cumulative token usage
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs sessions list --pretty -C /path/to/repo
```

## 4. Parallel DAG Waves

Pass JSON via stdin to `parallel` to run waves with bounded concurrency and cross-wave alias handoff (omit `role` by default):

```bash
node /home/stella/Projects/ccg-workflow/antigravity-ccg/bin/ccg-codex.mjs parallel -C /path/to/repo - <<'EOF'
{
  "maxWorkers": 3,
  "tasks": [
    {
      "id": "plan",
      "mode": "run",
      "alias": "feature-plan",
      "model": "gpt-6.2-sol",
      "effort": "high",
      "prompt": "Original Goal: ... In Scope: Design module X in src/x.ts. Out of Scope: ... Done When: ..."
    },
    {
      "id": "impl-a",
      "mode": "fork",
      "session": "feature-plan",
      "dependencies": ["plan"],
      "model": "gpt-6.2-sol",
      "effort": "medium",
      "sandbox": "workspace-write",
      "prompt": "Implement part A only. Do not run test/smoke/hash scripts."
    },
    {
      "id": "impl-b",
      "mode": "fork",
      "session": "feature-plan",
      "dependencies": ["plan"],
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
