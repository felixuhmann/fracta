# Fracta

Give Fracta a prompt and follow the work in a task tree. A grader decides whether one worker can finish the task. Larger jobs split into smaller ones. A separate reviewer checks the plan and the final answer.

![Fracta splits a goal into tasks, reviews each split, runs independent tasks in parallel and sends failures back for revision.](docs/images/fracta.svg)

## Run your own prompt

Use Node.js 22.13 or newer. In the repository root, run

```sh
npm ci
npm start
```

1. Open [Fracta](http://127.0.0.1:3000). Set `PORT` before starting to change the port.
2. Select **New run** in the sidebar or the mobile menu. Describe the result you want in **Prompt**. Paste optional notes, code, or data into **Reference text**.
3. Get an API key from the [xAI console](https://console.x.ai/). Open **Connect Grok** in the header and enter your **xAI API key**. Select **Connect Grok** in the dialog. Select a text model available to your account.
4. Check **Run guardrails**, then select **Start run**. Each model request can incur charges. A simple answer normally takes three requests for grading, writing, and review.
5. Select a task to inspect its decision and files. If Fracta asks a question, enter your answer in **Resolution** and resume.
6. Preview or download `answer.md`. Fracta displays Markdown as plain text and draws any fenced `svg` block, such as a floor plan. It can return code but cannot execute it or act on other services. Only SDK sessions can search the web (see below).

The key stays in the local server's memory for your browser session. To clear it, select **Connected**, then **Disconnect**, or stop the server. Closing a tab leaves the server running. Fracta sends your prompt, relevant reference text, clarifications, and work products to xAI over HTTPS. Keep secrets out of those inputs. The server saves run data on disk.

To skip step 3, put `XAI_API_KEY=xai-…` in `.env` and restart the server. It checks the key with xAI at startup and connects every signed-in account that has no key of its own. All of those accounts share the key and its charges. A key entered in **Connect Grok** takes precedence for that account. If the server key fails its check, the server logs the error and ignores it.

## Explore the workspace

Fracta opens a preview of **Mission control**. You can explore the example before you start a run. Select **Edit input** to change the data or import a CSV. On small screens, open the menu to switch examples.

- **Graph** shows how tasks split. Drag the canvas to pan, use the zoom controls, or expand the graph. Select **Fit tree** to recenter. **Replay animation** repeats the entrance without starting any work. Fracta honors your device's reduced motion setting.
- **Database** lists the same tasks. Search the table, select a column heading to sort, filter by status, or group by parent or status. Expand a group to see its tasks. These controls only change the view.
- **Timeline** shows the most recent run events first.

Select a graph node or table row and open **Transcript** to follow the current role and elapsed time. When xAI signals that the model is thinking, the transcript shows **Thinking**. Once the reply starts, you can see how many bytes have arrived. That count includes the reply format, so it differs from the final file size. SDK runs identify common tool requests without showing their arguments.

After Fracta validates a reply, the transcript shows the role's explanation or completion report. Private reasoning and unfinished files stay out of the transcript. Open **Details** for verified files. Press Command+K or Ctrl+K to search for a task or file across the current tree.

## Adjust the limits

Open **Run guardrails** before you start or when you resume. The defaults limit waiting, parallel work, and billable attempts. Resuming keeps completed work and starts already used.

| Setting | Default | What it controls |
| --- | --- | --- |
| Session starts | 40 | Total role attempts, including rejected plans, retries, repairs, and cancelled admissions. |
| Tasks | 12 | Total tasks, including the root. |
| Split depth | 3 | Levels below the root. Zero prevents splits. |
| Revisions | 1 | Automatic corrections per task after a rejected plan or output. |
| Retries | 1 | Extra attempts after a failed request or invalid reply. |
| Output bytes | 131072 | Combined size of files from one worker. |
| Running | 2 | How many turns can run at once. The optional embedded SDK has a ceiling of two. |
| Outstanding | 4 | How many open, queued, or running attempts the coordinator can admit across runs. |
| Queue time | 90 seconds | Time allowed to open a session and wait for execution. |
| Turn time | 300 seconds | Time allowed after execution starts. Web research needs more than a plain answer. |
| Spend | Off | Pause new attempts once reported cost reaches the USD threshold or cost is unknown. Already admitted turns can still incur charges. |

A start counts one attempt, regardless of token usage. The spending threshold cannot guarantee a final bill. Check your provider's billing page for actual charges.

## Try the examples without a key

With `npm start`, both examples use scripted model replies and a local queue. The Grok Agent SDK serves the channel, stores run state, and publishes artifacts. These examples make no model requests, even when you connect a key.

- **Mission control** builds an offline dashboard. Inspect the event timeline to see a milliseconds mismatch get corrected. Download `index.html` and open it offline. Change the reading at 20 seconds to 80 °C and run again. The heat alert disappears.
- **Maximum** finds the largest value in a list. Clear the numbers, start a run, then supply numbers to resume.

The flight log must start with `seconds,altitude_m,temp_c` and contain finite numeric rows in strictly increasing time order. The first alert uses a strict threshold above 80 °C. Fracta checks the finished chart against the original log. Each file has a 128 KiB ceiling. A large CSV can produce a larger JSON or HTML file that fails verification.

## Return to a run

Keep the run URL and use the same browser profile. State lives in `~/.fracta/demo` for the default server and `~/.fracta/live` for the optional SDK mode. Use one server per directory. The UI exposes only your runs and verified downloads. The SDK listens on a private loopback port.

Locking your Mac leaves the server running while the computer stays awake. System sleep pauses local work and can interrupt requests. On macOS, use `caffeinate -i npm start` to prevent idle sleep while the server runs.

After a server restart, reconnect your xAI key. Fracta pauses interrupted xAI requests because it cannot retrieve their replies. Retrying may incur another charge. SDK sessions have separate recovery through their event streams. An ambiguous SDK admission holds its reservation until reconciled.

## Optional SDK account

For SDK-backed model sessions and live examples, sign in with Cursor credentials. The project pins `@grok/agent-sdk` 0.8.2 and configures `grok-4.7`. Account access and model availability must be verified with a live run. This mode and live evals can incur charges.

```sh
npx agent-sdk login
npx agent-sdk whoami
npm run validate
npm run live
```

In this mode, examples use SDK sessions. Connecting an xAI key switches your own prompts to the selected xAI model.

### Web research and drawings

In SDK mode, your own prompts run on Grok Build credits when no xAI key is connected. Workers can then call the built-in `webSearch` and `webFetch` tools, for example to find contractors near a site, and must cite a URL for each fact. Graders and reviewers fail if they call a tool. Try a prompt like "Plan a 3-bedroom house on a 600 m² plot near Vienna, draw the floor plan and list five local builders who could quote for it." Each search adds tokens to that worker's session, so set **Spend** under guardrails. The xAI key path has no web tools.

## Develop the frontend

The React and TypeScript frontend lives in `web/`. Vite builds it into `dist/`. Hono serves the app and forwards allowed requests to the private SDK channel. Both `npm start` and `npm run live` build the frontend before launching the server.

Run `npm run dev` to rebuild on frontend edits. Refresh the page after a rebuild. Restart the command for server changes. This keeps the app and its HTTP-only session cookie on the same loopback origin during development.

The UI uses Radix components, local shadcn-style controls, Tailwind CSS, and the theme variables in `web/style.css`. D3 computes the tree layout and handles pan and zoom. The browser loads fonts and scripts locally.

## Verify changes

```sh
npm run check
npm test
npx playwright install chromium --only-shell
npm run browser
npm run validate
npm run evals -- --list
```

The browser test runs the local app with simulated xAI HTTP replies. It checks connection isolation, spending and session limits, reconnection, review, and Markdown preview. It checks graph motion, task search, database grouping, and status filters. It also reloads a running example, opens a downloaded dashboard offline, imports a changed CSV, and resumes a blocked task on a phone-sized viewport. Run `SCREENSHOTS=1 npm run browser` to save desktop and mobile screenshots in `.audit/`. HTTP tests restart the server and check event replay and download authorization. Listing evals makes no model calls.

After SDK sign-in, stop the live server before running `npm run smoke:live`. This checks a real grade, worker, and file download. Add `-- --dashboard` to run both examples. The script prints elapsed time, usage, cost when available, and the number of corrections. It writes a filtered event fixture and any dashboard under `~/.fracta/checks`. Use `npm run evals` to execute live SDK cases.

[Architecture and HTTP routes](ARCHITECTURE.md) · [Meeting and Grok SDK review](docs/plan-review.md)

## Host Fracta on a server

The default server only listens on `127.0.0.1` and accepts requests for that address. To run it behind a reverse proxy with HTTPS, build the `Dockerfile` and set these variables:

| Variable | Example | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://fracta:…@db:5432/fracta` | PostgreSQL connection. Migrations run at startup. |
| `PUBLIC_ORIGIN` | `https://fracta.example.com` | The address browsers use. Requests must carry this host and origin, and sign-in cookies become `Secure`. |
| `HOST` | `0.0.0.0` | Listen address. The image sets it, so the proxy can reach port 3000. |
| `CLIENT_IP_HEADER` | `cf-connecting-ip` | Optional. A header your proxy sets with the visitor's IP, so sign-in rate limits apply per visitor. Only set it if clients cannot reach the server without that proxy, since they could otherwise forge it. |

Mount a volume at `/home/node/.fracta`. It holds run state and the key that signs sessions, so sign-ins and runs survive a redeploy. Anyone who can reach the site can create an account, and each account connects its own xAI key. The optional SDK mode needs `npx agent-sdk login`, which the image does not provide.

## Developing with Codex

Run `sh scripts/setup-pstack.sh` once per checkout to install [pstack](https://github.com/backnotprop/pstack) locally. The [project settings](.agents/pstack-models.md) use the active model with high reasoning and Claude Opus 5.5 for Arena cross-vendor judging.
