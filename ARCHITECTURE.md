# Fracta architecture

**Revised plan · 18 December 2026** · [Grok Agent SDK](https://docs.grok.com/build/agents-window/agent-sdk) · TypeScript

Fracta answers one question at every node in a project tree.

> Can one agent finish this task in one session, given these inputs and checks?

A yes creates a leaf. A no prompts a split. A missing input pauses that branch. The user should be able to see why each decision happened, inspect the result of any leaf and open the finished build.

Use the [Grok Agent SDK][sdk] for the private channel, storage, artifacts, and optional SDK sessions. Fracta decides what can run, what counts as success and what must change after a failure. The [meeting and SDK review](docs/plan-review.md) records the evidence behind these choices.

## User prompts

Open on an empty task. A goal and optional reference text define a document request. The goal can contain up to 16,000 characters and the reference up to 32,000. Only explicit example selection or a structured example input selects a demo contract. Example guides stay outside the agent instructions.

The default server verifies a browser's xAI key with the [language model catalog](https://docs.x.ai/developers/rest-api-reference/inference/models). It keeps the key in process memory and binds access to an HTTP-only browser cookie. A run records the selected model. Each role gets a separate [chat completion](https://docs.x.ai/developers/rest-api-reference/inference/chat-completions). Disconnect aborts outstanding calls and clears the key. A restart pauses interrupted calls for an explicit retry. A provider may have billed the original request.

Each document worker produces one Markdown file. A split assigns the parent output to a child that combines the other outputs. Dependencies name intermediate files such as `part-notes.md`. Workers receive only their declared inputs. The host checks names, size, and nonempty content. A fresh reviewer compares the candidate `answer.md` with the original prompt, reference, and clarifications before publication. A rejection returns feedback to its writer. This review uses the same selected model and cannot guarantee factual accuracy.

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

Run one local Node.js process. Embed the SDK with [`serve()`][config] in single-agent mode. Put the TypeScript coordinator behind a [custom channel][channels] at `bot/channels/fracta.ts`. Keep the UI on a separate origin from the private SDK routes. The UI server forwards only Fracta requests and authorized downloads. Keep the SDK on loopback with a server-held bearer token.

```text
Browser ─── goal, inputs, resume, cancel ──► Fracta channel
        ◄── safe events, verified files ───        │
                                                   ▼
                                      TypeScript coordinator
                                      ├─ grade, split, review
                                      ├─ resolve conflicts
                                      └─ verify and publish
                                            │          ▲
                              eligible work │          │ events and results
                                            ▼          │
                                      Grok Agent SDK
                                      FIFO queue · sessions · artifacts
```

| Use from Grok | Keep in Fracta |
| --- | --- |
| Typed routes, authentication, `send()`, session lookup, completion, interruption and replay | Task identity, admission rules, revision history and recovery |
| Agent-wide FIFO turn queue and usage reports | Dependency readiness, run budgets and deadlines |
| Sandboxed workspaces, direct file tools, durable host files, typed artifacts and downloads | Input selection, immutable versions, trusted checks and safe assembly |
| Playground, traces, hooks and evals | Sanitized tree, explanations, progress and final verification |

Grok supports [specialist delegation][subagents] and its [underlying SDK][nested] permits children and grandchildren. A logical Fracta node may need several independent decisions. Give each role attempt a fresh session and keep native `task` off so every start passes the same review and budget rules. No worker can launch its own reviewer. Fixed assembly and deterministic checks consume no model turns.

## Planning and execution

| Role | Receives | Required result |
| --- | --- | --- |
| Grader | Task, input sources, checks and session limits | `ready`, `split` or `blocked`, with evidence |
| Planner | Task, grader evidence, parent constraints and any objections | At least two distinct children, output owners, inputs, interfaces and checks |
| Reviewer | Parent requirements and all proposed sibling contracts | Approval of that exact revision or specific conflicts and missing requirements |
| Worker | One approved leaf, declared inputs and acceptance checks | Named output files and a short completion report |

1. **Grade the root and each accepted child.** A ready task names a deliverable, known input sources, a trusted check and a reason it fits one turn. The grader lists the substantial, independently checkable work that remains and estimates total seconds and output bytes. The coordinator requires a split if the list has multiple entries or either estimate exceeds its limit. A maximum over three numbers qualifies as one task. Combining verified inputs can also fit one worker. An unknown source blocks the branch and produces a concrete question. A known source that has yet to publish allows grading, while execution waits.
2. **Validate each proposed split.** Require coverage of the parent goal and explicit schemas and units for handoffs. Derive dependencies from producers. Reject duplicate ownership, unresolved references, cycles including those through parent exports, unrecognized checks and children that merely restate the parent. Check depth, node count and remaining starts before accepting a proposal.
3. **Review before descent.** A fresh reviewer checks sibling compatibility, coverage and assumptions. Freeze the approved contract versions together. No proposed child can be graded or executed before approval. Other approved branches can advance independently.
4. **Release work when inputs pass.** Bind each required artifact to a validated version. The display needs the agreed schema and a fixture. The analysis worker needs real samples. Recheck the bindings immediately before dispatch and again before publication.
5. **Verify upwards.** A branch publishes its promised outputs after its children and its own checks pass. At the root, independently compare the finished artifact with the original goal and source data. Route any failed check through [conflict resolution](#conflict-resolution).

### A leaf contract

```json
{
  "id": "analyze",
  "parentId": "telemetry",
  "revision": 1,
  "goal": "Keep the samples and compute the peak altitude and first heat alert.",
  "inputs": [{ "from": "parse", "artifact": "samples.json", "schema": "samples-v1", "timeUnit": "s" }],
  "outputs": [{ "artifact": "flight.json", "schema": "flight-v1", "timeUnit": "s" }],
  "checks": ["flight-schema", "peak-matches-samples", "first-temp-above-80"]
}
```

The coordinator resolves check names to trusted functions and records input digests on each attempt. Model output cannot introduce commands. For the demo, `flight.json` contains `samples`, `peak_m` and `first_alert_s` (null if absent). The assembler embeds the verified data in a JSON element named `flight`.

## Session queue and limits

Open **Run guardrails** before starting or resuming to change any default. The coordinator keeps ineligible work in the tree. The direct xAI adapter and local examples each use a FIFO queue. The optional SDK mode uses one mount with [`maxRunningTurns: 2`][config]. Each new admission uses the run's outstanding limit against the total across runs. The UI distinguishes waiting for input, ready, queued, and running.

| Default | Enforcement |
| --- | --- |
| **400 session starts per run** | Count all role attempts including rejected plans, repairs, re-grades, retries and admitted turns cancelled while queued. Replaying a session or reading a file is free of starts. |
| **4 running, 8 outstanding** | Count outstanding attempts across runs, including sessions being opened, to limit stale queued work. Leave further eligible roles in the tree. |
| **60 nodes, depth 6** | Root is depth zero. Count the current proposed tree including the root. Preserve replaced revisions in history. A limit never makes a task ready. |
| **3 revisions per node** | Charge a rejected split to its planner node and a failed output to its leaf. Keep stable node identities and revision counters through replans. Pause for a decision once the corrections are used up. |
| **600 seconds waiting, 1200 seconds running** | Start the queue deadline at dispatch and the separate turn deadline at `turn.started`. On expiry, stop the attempt and report the phase that timed out. |
| **3 retries** | Retry a failed request or invalid role reply, passing the specific failure reason as feedback. Zero disables retries. |
| **1 MiB per worker** | Limit the total output bytes from an attempt. The host also caps each file at 1 MiB. |
| **No spending threshold** | When configured, stop new starts at the threshold or if reported cost is unknown. |

For a successful example run on the first pass with `N` nodes and `S` splits, budget `N` grades, `S` plans, `S` reviews and `N − S` workers. That totals **`2N + S`**. Each split adds at least two edges, so `2S ≤ N − 1`. At 12 nodes there are at most five splits, giving **29 starts**, far below the default budget. The five-node dashboard needs 12. A document run adds one final answer review, so a single leaf needs three starts. Repairs and retries share the spare capacity. A run may still pause if several branches need work.

- Serialize admissions in the coordinator. Reserve one start against a unique run, node, revision, role and attempt before `send()`. Convert the reservation to a counted start on admission. Release only confirmed non-starts. Hold ambiguous reservations until reconciled.
- Before expanding a split, account for all spent and reserved starts plus the minimum remaining roles across the proposed tree. Count each role once. Assume ungraded children can be leaves and recompute on each split. Pause if the total would exceed the configured budget. With the default budget, refuse start 41. Preserve completed work and report the shortfall.
- Record usage once per turn. Use the SDK [cost endpoint][http] or divide [xAI cost ticks](https://docs.x.ai/developers/cost-tracking) by 10 billion to get USD. Show missing costs as unknown. Support an optional run spending threshold. When configured, pause new dispatch if estimates are unavailable or the threshold is reached. Already admitted work can incur further cost. Verify the account’s grant and measure a full run with a repair before choosing a dollar default.

## Conflict resolution

Record the failed requirement, expected and actual values, affected nodes and contract versions. Give the responsible planner that evidence and only the relevant contracts.

| Trigger | Decision owner | Action |
| --- | --- | --- |
| Proposed siblings disagree or omit a requirement | Planner for that split | Reject the proposal, revise it and repeat validation and independent review before releasing children. |
| One worker fails a check within an unchanged interface | Immediate parent | Increment the affected leaf’s revision and return the failed assertion to that worker in a fresh attempt. Preserve valid siblings. A failed root leaf uses the same correction allowance under the coordinator. |
| Two branches need a shared interface changed | Lowest common ancestor owning both contracts | Freeze affected producers and downstream consumers. Reopen the shared split, revise the interface and submit all siblings for independent review. Escalate further only if the fix changes an enclosing contract. |
| Required source is missing | User through the blocked node | Ask for the named input. Validate the response, version it and re-grade the affected task. Unrelated branches continue. |
| Correction allowance exhausted or root conflict unresolved | User through the run | Pause with the conflicting requirements, attempted fixes and last valid outputs. Require an explicit resolution or budget change before resuming. |

**Example.** Telemetry promises seconds while Display expects milliseconds. Reject the root split before either child is graded. If a parser later writes milliseconds despite agreeing to seconds, repair just the parser. If both branches must adopt a new time unit, their shared owner is the root. It must approve a revised plan through a fresh review.

For a malformed response or failed turn, allow one retry by default for the same role with the error attached, subject to the same start budget. Pause on repeated failure. A timeout requires explicit resume. If a running worker timed out, resume sends its previous time limit and feedback to a fresh grader to reassess the work. A timeout before execution leaves the role unchanged. For a semantic failure, use the revision rules above.

On reopening, revoke publication rights for affected attempts immediately. Withdraw pending work and request stops for queued or running attempts. After approval, re-grade changed task contracts and re-run consumers whose bound inputs or interfaces changed, including transitive consumers. Keep unaffected artifacts. Ignore late results for superseded attempts, but count their usage. Recheck the assembled root before marking the run complete.

## Grok integration

### First local experiment

Use Node.js 22.13 or newer. Live SDK sessions require a separate account. Follow the [quickstart][sdk], record the installed version and pin the working SDK and model settings. The checkout pins the SDK in package-lock.json. See the README for local commands.

```sh
npm install --global @grok/agent-sdk
agent-sdk version
agent-sdk login
agent-sdk init ./agent
cd agent
```

Remove the scaffolded [memory hook and Memory instructions][memory]. Its journal spans sessions. Remove unused tools, connections, extensions and workspace seeds. Set a clean parent directory for isolated session workspaces. Avoid a shared `workspaceDir`. Keep state, credentials and traces outside source control.

Use one project with four role contracts in `bot/instructions.md`. Select the role in the host-generated request. Provide task data separately from instructions. Start with this [agent configuration][config] for file-based workers.

```ts
import { defineAgent } from "@grok/agent-sdk";

export default defineAgent({
  name: "Fracta",
  tools: ["read", "edit", "ls", "webSearch", "webFetch"],
  local: { sandbox: true },
  concurrency: { maxRunningTurns: 2 },
});
```

All roles on this mount share the file allowlist. Give non-worker roles empty session workspaces and pass their contracts in the message. Every role may use the web tools. Role replies are parsed leniently: unknown keys are dropped and JSON wrapped in prose or Markdown fences is accepted. Keep shell disabled. The SDK adds MCP separately, so inspect discovered connections and test effective access. Use [strict project loading][config] plus `agent-sdk validate --dir .` and `agent-sdk info --dir . --json` before any live turn.

### Channel and session lifecycle

1. Register typed run routes under `/v1/channels/fracta`. Validate requests and enforce run ownership. Use the local channel’s `waitUntil` for background execution. Keep a single writer for each run. Store the private attempt ledger and tree snapshots in SDK host storage and append ordered, sanitized run events for UI replay.
2. Use `send()` without a continuation token for a fresh [session handle][types]. Persist a unique attempt title, session ID and turn ID when available. If admission is uncertain, inspect owned sessions and reconcile before resending. A label alone cannot guarantee idempotency.
3. Use channel events for `turn.queued`, `turn.started` and progress. Await `waitForCompletion()` for the typed outcome. Apply each terminal transition once. On interruption, use `getSession()` and `getEventStream({ startIndex: lastApplied + 1 })` to recover. Deduplicate by session ID and index. Reconcile unfinished attempts before any new dispatch after restart. Pause ambiguous cases.
4. Finish on `turn.completed` or `turn.failed`. Chat sessions can remain in `session.waiting`. Reject missing, oversized or malformed results. Parse role JSON and validate it with Zod. A [tool output schema][tools] alone does not validate a model reply. Use [hooks][hooks] for telemetry only, since they run after events are recorded.
5. On cancellation, record intent and block new admissions first. Drop pending work, call the SDK [stop route][http] for admitted sessions and stop any session that finishes opening late. Treat `turn.failed` with status `cancelled` as an interruption. Never trigger automatic repair for cancellation. Reconcile stop races and include late usage without accepting results.

### Files and publication

Seed each worker’s `workspaceFiles` with only its declared, verified inputs. Accept only approved relative filenames, reject traversal, symlinks, project rules and configuration files, and enforce byte limits. After completion, use session-bound [`callTool("Read", …)`][tools] for each declared output without a model turn. Reject scratch-workspace fallbacks. Verify file creation, retrieval and isolation on the pinned SDK before building the UI.

Run trusted checks on the returned bytes. Store immutable copies by digest in host-controlled storage. Publish verified output with [`ctx.artifacts.tag()`][artifacts] using typed metadata, contents, MIME type and a unique key including run, node, revision, filename and digest. Disable model tagging. Keys can be overwritten and records can expire, so keep provenance and the active version pointer in the coordinator. Check that a download still belongs to an approved version.

Escape embedded JSON and serve generated HTML as a download. Preview only inside a sandboxed iframe with scripts allowed, no same-origin access and a restrictive network policy. Never run generated scripts in the coordinator. Keep [Playground][playground] and raw traces private.

### Run controls

Expose these paths relative to the Fracta channel. The local UI server forwards only these routes. Progress queries require no model session.

| Route | Behavior |
| --- | --- |
| `GET /mode` | Return connection status and available model IDs. |
| `POST /connection` | Validate an xAI key and keep it in memory for this browser. |
| `DELETE /connection` | Disconnect this browser and abort its xAI requests. |
| `POST /runs` | Validate the goal, optional context, selected model, and limits. An example can specify CSV or numbers. Return the initial snapshot. |
| `GET /runs/:id` | Show the tree, approvals, blockers, queue positions, usage and remaining starts. |
| `GET /runs/:id/events` | Stream safe events over SSE. Replay from the last run event ID without repeating work. |
| `POST /runs/:id/resume` | Supply missing input, resolve a conflict or adjust a limit against the expected revision. Reject stale submissions and retain spent budget. |
| `POST /runs/:id/cancel` | Cancel the run idempotently, preserve checked artifacts and suppress late publication. |
| `GET /runs/:id/artifacts/:key` | Authorize the handle and stream the verified SDK artifact or its matching immutable copy. |

## Implementation order

| Stage | Build | Acceptance test |
| --- | --- | --- |
| 1. SDK integration | Embedded host, channel, role schemas, fixture adapter and worker file round trip | One real grade returns `ready`. Reject malformed JSON. Confirm a second session cannot read the first worker’s files. Save a sanitized fixture. |
| 2. Planning and queue | Readiness, review, admission ledger and SDK turn events | Test `ready`, `blocked`, pending input and split at maximum depth. Reject cycles and duplicate owners. Submit three overlapping turns and observe two running and one queued. Check 29 first-pass starts for a maximal split count, 40 total allowed and 41 refused. |
| 3. Conflict resolution | Revision checks, local repair, shared-parent escalation and resume | Reject incompatible units before descent, approve a correction and later change a shared contract across cousins. Only dependent results become stale. Test exhausted retries, cancellation while queued, late success and uncertain admission. |
| 4. Delivery | Artifact publication, assembly, root checks and live tree | Reconnect mid-run and replay a duplicate terminal event without publishing twice. Supply a missing input and resume. Change the CSV and verify the offline chart, peak, first alert, exactly 80 °C and no-alert case. |

Run coordinator tests offline with recorded events. Use [SDK evals][evals] for repeated grading, reviewer objections, tool use, event order and artifact assertions. Evals make real model calls and dry-run mode still executes reads. Measure elapsed time, usage and estimated cost for a complete live run with one correction.

**Demo exit test.** Start with a fresh prompt and CSV. Show why each branch stopped splitting, which tasks ran together and how a rejected split was corrected. Download the dashboard, open it offline and repeat with a changed reading. Finish with a trivial single leaf. If the dashboard fits one session, accept that outcome and use a larger task for the recursion demo.

[sdk]: https://docs.grok.com/build/agents-window/agent-sdk/quickstart
[nested]: https://docs.grok.com/build/agents-window/sdk/typescript#nested-subagents
[config]: https://docs.grok.com/build/agents-window/agent-sdk/reference/agent-config
[channels]: https://docs.grok.com/build/agents-window/agent-sdk/reference/channels
[subagents]: https://docs.grok.com/build/agents-window/agent-sdk/reference/subagents
[memory]: https://docs.grok.com/build/agents-window/agent-sdk/reference/memory
[types]: https://cdn.jsdelivr.net/npm/@grok/agent-sdk@0.8.2/dist/types.d.ts
[tools]: https://docs.grok.com/build/agents-window/agent-sdk/reference/tools
[hooks]: https://docs.grok.com/build/agents-window/agent-sdk/reference/hooks
[http]: https://docs.grok.com/build/agents-window/agent-sdk/reference/http-api
[artifacts]: https://docs.grok.com/build/agents-window/agent-sdk/reference/artifacts
[playground]: https://docs.grok.com/build/agents-window/agent-sdk/reference/playground
[evals]: https://docs.grok.com/build/agents-window/agent-sdk/reference/evals
