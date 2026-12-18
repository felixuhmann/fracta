# Fracta architecture

**Draft · 18 December 2026** · [Grok Agent SDK](https://docs.grok.com/build/agents-window/agent-sdk) · TypeScript

Fracta answers one question at every node in a project tree.

> Can one agent finish this task in one session, given these inputs and checks?

A yes creates a leaf. A no prompts a split. A missing input pauses that branch. The user should be able to see why each decision happened, inspect the result of any leaf and open the finished build.

## The first demo

**Proposed prompt** — “Build an offline mission control dashboard from this flight log. Plot altitude over time, show peak altitude and mark the first temperature above 80 °C.”

Supply a small CSV with columns `seconds,altitude_m,temp_c`. The output is a single downloadable HTML file. This gives us a visible result and an independent way to check the agents' work. The same planner should also handle a one-step request without forcing a tree.

One possible plan, assuming the grader asks for two splits, looks like this.

```text
Mission dashboard                             assemble and test index.html
├── Telemetry                                 publish flight.json
│   ├── Parse and validate rows               samples.json
│   └── Compute peak and first alert          flight.json, needs samples.json
└── Display                                   view.html, uses the flight.json contract
```

The display worker can start alongside the parser using a tiny fixture. The analysis worker needs the actual samples. The assembler embeds the real data in the view and tests it. If one branch uses milliseconds and another expects seconds, the reviewer should catch that before either worker runs.

## Runtime

Use one local Node.js service for the coordinator, a small browser UI and a separate Grok Agent SDK process. Keep the task tree in memory for the demo. Append safe events and immutable output files to a local run directory so the UI can replay a run.

```text
Browser ── goal / cancel ──► Fracta coordinator ── HTTP ──► Grok Agent SDK
        ◄── tree events ───       │      ▲       ◄── NDJSON ── fresh sessions
                                 │      │
                                 ▼      │
                          artifacts and checks
```

**Fracta owns recursion.** The SDK lets a model call specialists with the `task` tool, but [nested subagent directories are ignored](https://docs.grok.com/build/agents-window/agent-sdk/reference/subagents). A queue in TypeScript can grow branches to different depths, enforce review before descent and stop spending when a run hits its limits. Each role below gets a fresh SDK session with its own instructions and inputs. A session never launches the next one.

| Role | Receives | Returns |
| --- | --- | --- |
| Grader | Task, available input contracts, checks, session limits | `ready`, `split` or `blocked`, with a short reason |
| Planner | Task, grader feedback and parent constraints | Children with inputs, owners, outputs, dependencies and checks |
| Reviewer | Parent requirements and all proposed siblings | Approval or specific conflicting contracts and missing requirements |
| Worker | One leaf, agreed interfaces and only its declared inputs | Named artifact contents and a brief completion report |

The coordinator assembles outputs using a fixed recipe for the demo. A general integration agent can wait until we have evidence that the recipe is too restrictive.

## Planning and execution

1. **Grade the root and each accepted child.** A ready task has a bounded deliverable, known input sources, a checkable result and a credible path to completion in one session. A promised dependency can be known but still pending. Ask for clarification when a required source is unknown.
2. **Split only when needed.** Ask for independent pieces with explicit handoffs. Reject duplicate output owners, unknown references, dependency cycles and children that just restate the parent. A child may expose an output through its parent.
3. **Review each split before descending.** A separate session checks coverage, interface compatibility, units and assumptions. Return objections to the planner for that node. Freeze the approved contracts before grading its children.
4. **Schedule ready leaves.** A node's parent describes scope. Its dependency edges describe execution order. Start a worker when its required artifacts have passed checks. A branch publishes its promised outputs only after its children and its own checks pass.
5. **Verify and recover.** Validate returned files and run trusted checks. Send failures to the immediate parent with the failed assertion and actual result. Revise only the affected work. Recheck siblings on contract changes, invalidate consumers of changed outputs and ignore results from stale revisions. Escalate unresolved conflicts one parent at a time. A failed root pauses for the user.

### A leaf contract

```json
{
  "id": "analyze",
  "parentId": "telemetry",
  "revision": 1,
  "goal": "Keep the samples and compute the peak altitude and first heat alert.",
  "inputs": [{ "from": "parse", "artifact": "samples.json" }],
  "outputs": ["flight.json"],
  "checks": ["flight-schema", "peak-matches-samples", "first-temp-above-80"]
}
```

Derive dependencies from input producers. Resolve each input to a validated artifact version before dispatch. The coordinator maps check names to trusted functions. Model output cannot introduce shell commands. For the demo, `flight.json` contains `samples`, `peak_m` and `first_alert_s` (null if absent). The view reads that data from an embedded JSON element named `flight`.

**Proposed starting limits** — Two concurrent sessions, root depth zero, maximum depth three, 12 nodes and 24 total session starts per run, including repairs. Allow one revision per node and 90 seconds per turn. Reserve capacity before dispatch. On a limit, pause with the unmet condition and preserve completed work. A depth limit never implies a task is ready. Track usage and estimated cost separately from these limits.

## Grok integration

Use [`@grok/agent-sdk`](https://docs.grok.com/build/agents-window/agent-sdk/quickstart). It provides the `agent-sdk` CLI, TypeScript agent definitions, Markdown instructions and a local session server. The [standalone `grok -p` CLI](https://docs.x.ai/build/cli/headless-scripting) handles one-off prompts. The [lower-level Grok Build TypeScript SDK](https://docs.grok.com/build/agents-window/sdk/typescript) uses `@cursor/sdk`. Fracta only needs the Agent SDK for this design.

### First local experiment

These are setup steps for implementation. The repository currently contains the plan only. Use Node.js 22.13 or newer and a Grok Build account. Record the tested SDK version and pin it for the team.

```sh
npm install --global @grok/agent-sdk
agent-sdk version
agent-sdk login
agent-sdk init ./agent
cd agent
```

Start with a single agent project. Replace the scaffold instructions in `bot/instructions.md` with the four role contracts above. The coordinator selects a role in each request. Treat artifact contents as data. Require one JSON object matching that role's schema. Remove unused example tools and integrations. In `bot/agent.ts`, start with the following [agent configuration](https://docs.grok.com/build/agents-window/agent-sdk/reference/agent-config).

```ts
import { defineAgent } from "@grok/agent-sdk";

export default defineAgent({
  name: "Fracta",
  tools: [],
  local: { sandbox: true },
  concurrency: { maxRunningTurns: 2 },
});
```

Workers return small files as JSON strings for this first example. This keeps the agent away from the host shell and lets Fracta enforce output paths. The SDK can still expose MCP tools. Inspect the discovered tools and connections before using real inputs. Keep session workspaces separate and credentials on the server.

```sh
agent-sdk validate --dir .
agent-sdk info --dir . --json
agent-sdk run --dir . --message 'Grade a task to return the maximum of [2,7,4].' --json
agent-sdk serve --dir . --mode single --host 127.0.0.1 --port 3100 --no-schedules
```

The smoke turn uses model credits. Verify the printed server address, local authentication and a real response before wiring the UI. Bind locally and keep the default authentication checks. Keep SDK traces outside version control.

### Session adapter

1. Send `POST /v1/session` with a `message` containing the role and serialized input. Store the returned `sessionId` against the run, node, revision and attempt. A session ID is separate from a task ID.
2. Read `GET /v1/session/{id}/stream?startIndex=0` as newline-delimited JSON. Resume from the last processed index plus one on disconnect. Do not start a second worker just because a stream broke.
3. On `turn.completed`, parse the final reply and validate it with a role-specific Zod schema. Record usage. Reject malformed or oversized outputs. HTTP chat sessions can stay open in `session.waiting`, so waiting for `session.completed` can hang.
4. On `turn.failed`, record the cause and apply the repair policy. On user cancellation or timeout, stop dispatch and send `POST /v1/session/{id}/stop` for affected active sessions. Ignore late results. Read `GET /v1/session/{id}/cost` for estimates.

See the official [CLI reference](https://docs.grok.com/build/agents-window/agent-sdk/reference/cli), [HTTP API](https://docs.grok.com/build/agents-window/agent-sdk/reference/http-api) and [session events](https://docs.grok.com/build/agents-window/agent-sdk/reference/sessions).

## Implementation order

| Slice | Deliverable | Evidence it works |
| --- | --- | --- |
| 1. Session adapter | One real grader turn, captured sanitized fixture and mock adapter | A tiny goal returns `ready`. A malformed reply fails validation. |
| 2. Coordinator | Queue, contract validation, review gate and revision tracking | A mixed-depth fixture runs siblings concurrently, rejects a cycle and catches a units mismatch before execution. |
| 3. Workers and assembly | Validated artifact store, dashboard assembly and checks | Changing the CSV changes the displayed peak. A reading of exactly 80 triggers no alert. A missing alert displays correctly. |
| 4. Live tree | `POST /runs`, `GET /runs/{id}/events` over SSE and `POST /runs/{id}/cancel` | Each node shows its decision, dependencies, status and output. Reconnecting replays events without duplicating work. |

Keep SDK traces private. Publish only task summaries, decisions, check results and artifact handles. Accept only declared relative filenames, reject traversal and symlinks, and cap file sizes. Escape embedded JSON for HTML. Preview generated code in an isolated iframe with scripts allowed, no same-origin access and a restrictive network policy. Never run generated scripts in the coordinator.

**Demo exit test** — Run the dashboard from a fresh prompt and fixture, open the resulting file offline, then change one reading and rerun. Show which branches ran together and why each stopped splitting. Finish with a trivial goal that produces a single leaf. If the model can solve the dashboard in one turn, keep that verdict and choose a more demanding example for the recursion demo.
