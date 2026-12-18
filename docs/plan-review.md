# Fracta plan review · 18 December 2026

**Keep the independent grader and the review after every split.** The original architecture draft follows the meeting on both points. Grok already runs agents, delegates work and streams results. Fracta’s contribution is deciding when a task is small enough, preventing incompatible plans from advancing and proving which verified inputs produced each result.

This review compares the draft at `dcad529` with the [verbatim meeting transcript][meeting] on `origin/main` at `a979a62`, the [team notes][notes] and the SDK documentation. It includes a check of the [0.8.2 type declarations][types]. No live Grok turn or billing test was run.

**Update after review.** The [revised plan](../ARCHITECTURE.md) adopts embedded SDK channels, isolated file workspaces, SDK artifacts and evals. The [queue and budget](../ARCHITECTURE.md#session-queue-and-limits) now allow 40 starts with two turns running at once. The [conflict policy](../ARCHITECTURE.md#conflict-resolution) defines who can reopen a split and how to resume. The findings below describe the original draft and the options considered.

## What the meeting settled

| Evidence in the transcript | How the plan follows it | What to prove |
| --- | --- | --- |
| [One agent, one session][stop] and [an outside grader][grader] | The grader can stop the root immediately or let branches reach different depths. | A trivial task stays a leaf. Hitting a depth or time limit never converts a split into a pass. |
| [Components, parallel work and dependencies][dependencies] | The tree expresses scope. Input producers determine execution order. | The parser and display can start together. Analysis waits for checked samples. The display needs the data contract and fixture only. |
| [Consistency check after each decomposition][checkpoint] | A separate reviewer sees all proposed siblings before descent. | Reject a seconds versus milliseconds mismatch before any child of that split is graded or executed. Re-review the correction. |
| [Parent sets boundaries and supplies inputs][inputs] | Each leaf gets one end-to-end task with named sources, outputs and checks. | An unrelated worker cannot retrieve another branch’s inputs, including through shared memory or a shared workspace. |
| [Recovery discussion][recovery] | Parent-first repair fits the preference expressed. Escalating one level at a time is a proposal. | Test both a local failure and a contract change affecting cousins. Retain unrelated results and reject late outputs from obsolete revisions. |

**Still open.** The group [favored a prototype][prototype]. The rocket illustrated scope. The dashboard, package, limits, UI, owners and submission format were never fixed by the meeting. [Consolidation by an agent and conversational progress queries][opening] were ideas. A fixed assembler and a live tree are reasonable first choices. The supplied [diagram](images/fracta.svg) also calls for root verification and a cost cap. The draft tracks estimates but only enforces counts and time.

## How much Grok covers

All four implementation stages can reuse SDK features. **The session adapter has the most overlap. The coordinator still needs Fracta’s decision rules.** A percentage would depend on implementation effort that has yet to be measured.

| Draft stage | Already available in `@grok/agent-sdk` | Fracta still needs |
| --- | --- | --- |
| 1. Session adapter | [Local server][config], [authenticated HTTP][http], [durable sessions][sessions], indexed replay, interruption, usage, estimated costs, [CLI and traces][cli] | Map each attempt to a node and revision, validate role replies, reconcile uncertain starts, handle cancellation races and mock the boundary. |
| 2. Coordinator | [Specialists][subagents], [independent peer agents][peers], per-agent FIFO turn limits, [typed channels][channels], [hooks][hooks] and [evals][evals] | Grade session fit, review before descent, validate coverage, ownership, references, units and cycles, schedule validated dependencies, budget the whole run and repair affected branches. |
| 3. Workers and assembly | [Per-session workspaces][config], seeded files, [direct file tools][tools], durable host files and key-value state, [typed artifact records and downloads][artifacts] | Bind input versions, validate file bytes and semantics, enforce immutable publication, assemble safely and verify the finished result against the original goal. |
| 4. Live tree | [Playground and timeline][playground], event streams, logs, [telemetry][otel] and session stop | Combine sessions into one safe run history, explain each split and blocker, display dependencies, cancel all affected work and isolate generated HTML. |

### Which Grok interface to use

- **Start with [Agent SDK][sdk] for the browser demo.** Keep the coordinator as plain TypeScript. Embed `serve()` locally if convenient. A [custom channel][channels] can validate route bodies and expose `send`, session lookup, direct tools and artifacts. Its [typed session handle][types] has `waitForCompletion()` and `getEventStream()`. Test this path before building a separate client. The draft’s HTTP boundary remains useful for process isolation. Choose one path for the prototype.
- **[Grok Build TypeScript SDK][build] is the lower layer.** The meeting named Grok Build without choosing a package. Its `@cursor/sdk` supports local and cloud agents, streaming, steering, resuming and cancelling. [Nested agents][nested] can reach children and grandchildren. With the root at zero, that gives two delegation levels. The draft allows three logical levels below the root. [Agent SDK discovery][subagents] ignoring nested definition folders says where definitions load. It does not establish that wrapper’s runtime depth. No reviewed source promises automatic sibling approval or version-aware repair.
- **[Grok Workflows][workflows] is the quickest terminal-only experiment.** JavaScript can launch parallel read-only agents, enforce JSON Schema responses, label phases and resume after an agent-budget pause. The documented entry point is terminal agent mode. No equivalent launch API was found in the Agent SDK HTTP contract. [Cloud Projects][projects] also plans and delegates coding work on eligible plans. A generic fan-out demo would duplicate existing Grok functionality.
- **[Grok API structured outputs][api] are an alternative for JSON-only roles.** The developer API supports constrained replies under supported schemas. It uses [separate developer billing][billing]. Fracta would supply more session infrastructure. Check the actual grant before switching.

### Other SDK features worth reusing

| When the need arises | What Grok provides | Constraint |
| --- | --- | --- |
| Give the reviewer separate instructions and tools | [Peer agents][peers] have their own projects and sessions. MCP `ask` starts work and `check` retrieves a pending reply. | Keep dispatch under coordinator control so a worker cannot approve itself. |
| Ask about progress from another client | [Channels][channels] can expose a validated status route. [Host-only MCP connections][connections] keep services hidden from the model and Playground. | Return the same filtered history used by the tree. A status lookup needs no model turn. |
| Test the finished dashboard | The [browser extension declarations][browser] include navigation, inspection and screenshot artifacts. | Restrict origins and isolate the preview. Keep the offline data assertions independent of any model’s screenshot judgment. |
| Share specialist tools or run larger coding tasks | [Extensions][extensions] package skills, tools and connections. [Cloud Agents][cloud] can work on a repository. | Cloud launches spend the account’s cloud-agent budget. Neither feature is required for a small CSV. |
| Compare automated grading strategies | [SDK evals][evals] include judges, repeated trials and assertions over events and tool calls. [Jev][jev] offers an experimental review integration. | Jev requires an additional service credential. Keep deterministic checks for arithmetic, ownership and dependencies. |

## Findings on the original draft

1. **Define the grader’s evidence.** Require a deliverable, named input sources, a trusted acceptance check and a reason it fits the session limits. Use `ready` for a small maximum calculation, `blocked` for an absent source and `split` for work exceeding the permitted output size that can be divided. A known but pending input can pass grading while execution waits. Use a deterministic mixed-depth fixture to test scheduling separately from live model judgment.
2. **State who can reopen a contract.** Under the proposed rule, the immediate parent handles fixes within a frozen interface. If two branches need a different shared interface, escalate to the lowest ancestor owning both. Pause affected consumers, revise and re-review that split, then invalidate only results that used changed inputs. Other branches may proceed. For missing inputs, provide a way to resume or explicitly require a new run for the prototype.
3. **Reconcile the budgets.** Each node needs one grade. Each split needs a planner and reviewer. Each leaf needs a worker. With fixed assembly and no retries, the total is `2 × nodes + splits`. The draft’s dashboard tree costs **12 session starts** for five grades, two plans, two reviews and three workers. Even a 12-node tree with only one split needs **25 starts**, above the proposed 24. Reserve room for repairs before accepting a split or lower the advertised capacity. A session can make several model calls. The [reported $30 per person][grant] is unverified for [SDK usage][usage]. Measure a full run and a repair before setting a spending policy. Estimates alone cannot guarantee a hard dollar ceiling.
4. **Make the final check explicit.** Independently recompute the peak and first reading strictly above 80 °C from the source. Check the chart, units and no-alert case offline. Change one reading and rerun. If the dashboard legitimately fits one session, keep that verdict and use a larger example to demonstrate recursion.

## SDK integration options considered

**Isolation.** Remove the scaffolded [memory hook and instructions][memory]. The default journal spans sessions. Keep separate workspaces under a clean parent directory. Run strict project discovery and inspect tools, hooks, rules and connections. `tools: []` disables built-ins including `task`. MCP is added separately and sandboxed calls can fail closed. Keep shell disabled even in the local sandbox, since shell access permits broad host reads. Use fresh grader and reviewer sessions. For different system prompts or permissions, use distinct agent projects.

**Worker outputs.** Start with small JSON replies and validate each role with Zod. The HTTP API documents no final-answer schema. A [tool’s Zod input][tools] is checked, while its advertised output schema is unenforced. For larger files, try a file-only worker seeded with `workspaceFiles`, then call session-bound `Read` without another model turn. Validate paths, size, bytes and domain checks before publishing. SDK artifact keys upsert across kinds and local retention defaults to 1,000 records. Use host-controlled revision-specific keys and preserve immutable copies. Treat downloaded HTML as untrusted.

**Transport and recovery.** A single mount uses `/v1`, while the default uses `/<slug>/v1`. Keep strict loopback auth and a private state directory. [CLI][cli] `run --dir` uses an ephemeral server. Exercise the intended server with `run --url` or the adapter itself. If a create response is lost, reconcile the attempt before retrying. The [HTTP contract][http] documents no creation idempotency key.

- Resume from the last applied index plus one. Deduplicate by session and event index. Finish on `turn.completed` or `turn.failed`. Validate the optional `data.result` before publishing. A chat can remain in `session.waiting`.
- Record cancellation before sending stop. A `turn.failed` with status `cancelled` must never trigger repair. Stop sessions that finish opening after cancellation. Ignore late results.
- Keep a sanitized run log. Raw events may contain reasoning, prompts and tool inputs. [Hooks][hooks] run after recording and cannot block a turn. Use them for observation. Run approval and publication checks in coordinator code.

**First proof.** Run offline fixtures for failed review, corrected review, cycle rejection, blocked input, stale output, duplicate events and cancellation. Then pin the SDK and model configuration, verify account coverage and run one real grade. Capture a sanitized response. Use [SDK evals][evals] for repeated role checks and event order. Evals use real model turns and dry-run mode still executes reads. Finish with one complete mixed-depth run including a repair, recording elapsed time, usage and cost.

[meeting]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md
[notes]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/README.md
[stop]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L675-L683
[grader]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L869-L889
[dependencies]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L691-L705
[checkpoint]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L779-L785
[inputs]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L895-L947
[recovery]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L709-L745
[prototype]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L949-L965
[opening]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L7-L19
[grant]: https://github.com/felixuhmann/fracta/blob/a979a62f1f7ea3dd1cc0eb6f531e57f4a5b681b8/docs/meetings/2026-12-18-recursive-planner/transcript.md#L69-L87
[sdk]: https://docs.grok.com/build/agents-window/agent-sdk
[config]: https://docs.grok.com/build/agents-window/agent-sdk/reference/agent-config
[http]: https://docs.grok.com/build/agents-window/agent-sdk/reference/http-api
[sessions]: https://docs.grok.com/build/agents-window/agent-sdk/reference/sessions
[cli]: https://docs.grok.com/build/agents-window/agent-sdk/reference/cli
[subagents]: https://docs.grok.com/build/agents-window/agent-sdk/reference/subagents
[peers]: https://docs.grok.com/build/agents-window/agent-sdk/guides/agent-to-agent
[channels]: https://docs.grok.com/build/agents-window/agent-sdk/reference/channels
[hooks]: https://docs.grok.com/build/agents-window/agent-sdk/reference/hooks
[evals]: https://docs.grok.com/build/agents-window/agent-sdk/reference/evals
[tools]: https://docs.grok.com/build/agents-window/agent-sdk/reference/tools
[artifacts]: https://docs.grok.com/build/agents-window/agent-sdk/reference/artifacts
[playground]: https://docs.grok.com/build/agents-window/agent-sdk/reference/playground
[otel]: https://docs.grok.com/build/agents-window/agent-sdk/guides/opentelemetry
[memory]: https://docs.grok.com/build/agents-window/agent-sdk/reference/memory
[connections]: https://docs.grok.com/build/agents-window/agent-sdk/reference/connections
[browser]: https://cdn.jsdelivr.net/npm/@grok/agent-sdk@0.8.2/dist/extensions/browser/extension.d.ts
[extensions]: https://docs.grok.com/build/agents-window/agent-sdk/reference/extensions
[cloud]: https://docs.grok.com/build/agents-window/agent-sdk/guides/cloud-agents
[jev]: https://docs.grok.com/build/agents-window/agent-sdk/guides/jev
[types]: https://cdn.jsdelivr.net/npm/@grok/agent-sdk@0.8.2/dist/types.d.ts
[build]: https://docs.grok.com/build/agents-window/sdk/typescript
[nested]: https://docs.grok.com/build/agents-window/sdk/typescript#nested-subagents
[usage]: https://docs.grok.com/build/agents-window/sdk/typescript#usage-and-billing
[workflows]: https://docs.grok.com/build/features/workflows
[projects]: https://docs.grok.com/build/agents-window/agent/projects
[api]: https://docs.grok.com/developers/sdk/typescript/structured-outputs
[billing]: https://docs.grok.com/developers/faq/accounts
