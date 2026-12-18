# Fracta

Fracta grades a goal, reviews proposed splits, and runs tasks when their inputs are verified. This prototype supports a flight dashboard and the maximum of a list of numbers. The dashboard is a single HTML download that works offline.

![Fracta splits a goal into tasks, reviews each split, runs independent tasks in parallel and sends failures back to the parent for revision.](docs/images/fracta.svg)

## Run the demo

Use Node.js 22.13 or newer. In the repository root, run

```sh
npm ci
npm start
```

Open [Fracta](http://127.0.0.1:3000). Set `PORT` to change the port. The demo uses the embedded Grok Agent SDK for the channel, host files, and artifacts. A deterministic adapter simulates model replies and the two-slot FIFO queue. It makes no model calls.

1. Start **Mission control** with the sample CSV. Open the event timeline to see the rejected milliseconds contract and corrected split. Select any task to see its evidence and files.
2. Download `index.html` and open it offline. Change the reading at 20 seconds to 80 °C and start another run. The heat alert disappears.
3. Choose **Maximum**. Clear the numbers, start the run, then supply numbers to resume. The task stays a single leaf.

The flight log must start with `seconds,altitude_m,temp_c` and contain finite numeric rows in strictly increasing time order. The first alert uses a strict threshold above 80 °C. The host generates the chart using a fixed template and checks it against the original log. Inputs and outputs have a 128 KiB file limit. An input near the limit can produce a larger JSON or HTML file that fails verification.

## Use a live account

The project pins `@grok/agent-sdk` 0.8.2 and the `grok-4.7` model from its configuration examples. The SDK uses Cursor credentials. Check account access and billing before running live commands. Live sessions and evals can incur charges.

```sh
npx agent-sdk login
npx agent-sdk whoami
npm run validate
npm run live
```

The server checks the project and credentials before a live run. Live mode lets the grader choose a single leaf or a split. The two examples define the available input formats, outputs and trusted checks. Editing the goal does not add new kinds of work.

State lives in `~/.fracta/demo` or `~/.fracta/live`. Use one server per state directory. Keep the browser cookie and the run URL to return to a run. Treat state and traces as private. The UI exposes only owned runs, safe events and verified downloads. The SDK runs on a private loopback port.

## Verify changes

```sh
npm run check
npm test
npx playwright install chromium --only-shell
npm run browser
npm run evals -- --list
```

The browser test reloads a running tree, downloads and opens the dashboard with networking disabled, then resumes a blocked maximum on a phone-sized viewport. The HTTP tests restart the Node process and check event replay and download authorization.

After signing in, stop the live server before running `npm run smoke:live`. This checks a real grade, worker and file download. Add `-- --dashboard` to run both examples. The script prints elapsed time, usage, cost when available and the number of corrections. It writes a filtered event fixture and any dashboard under `~/.fracta/checks`. Run `npm run evals` for the live SDK cases.

## Run controls

The UI origin accepts JSON at `POST /runs` with a goal, optional CSV string or numbers array, and optional limits. Read the snapshot at `GET /runs/:id` or subscribe to `GET /runs/:id/events` with an optional `Last-Event-ID`. Supply the snapshot revision to `POST /runs/:id/resume` with missing input, a resolution or updated limits. To reopen a shared split, include an `affected` array of node IDs and a resolution. Cancel with `POST /runs/:id/cancel` and an empty JSON object. Download current output keys at `GET /runs/:id/artifacts/:key`.

Each run allows up to 40 starts, 12 nodes, depth 3 and one automatic correction per node by default. The optional `limits.spending` threshold pauses new starts if the estimate is unavailable or reaches the threshold. Admitted turns can incur additional cost. If admission is uncertain, restart the host to reconcile it. An unresolved reservation stays held.

[Architecture and demo plan](ARCHITECTURE.md) · [Meeting and Grok SDK review](docs/plan-review.md)

## Developing with Codex

Run `sh scripts/setup-pstack.sh` once per checkout to install [pstack](https://github.com/backnotprop/pstack) locally. The [project settings](.agents/pstack-models.md) use the active model with high reasoning and Claude Opus 5.5 for Arena cross-vendor judging.
