import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type {
  ArtifactTagInput,
  ChannelHandlerArgs,
  ChannelSession,
  SendMessageOptions,
  ToolCallOutcome,
  TurnOutcome
} from '@grok/agent-sdk'
import { z } from 'zod'
import { bytesLimit, responses, roleSchema, type Job, type TurnEvent } from '../src/contracts.ts'
import { GrokDriver } from '../src/grok.ts'
import { initialTask } from '../src/mission.ts'

const sessionId = 's-123'
const title = 'run.root.1.worker.1'
const job: Job = {
  role: 'worker',
  title,
  revision: 1,
  maxBytes: 32,
  missing: [],
  files: { 'context.txt': 'Meet on Monday.', 'part-extra.md': 'private' },
  task: initialTask({ goal: 'Write a meeting reminder.', context: 'Meet on Monday.' })
}
const event = (index: number, type: string, data: unknown = {}) => ({
  sessionId,
  turnId: 'turn_1',
  index,
  type,
  data
})
const report = '{"report":"Wrote answer.md"}'
const usage = { inputTokens: 20, outputTokens: 4, cacheReadTokens: 15, cacheWriteTokens: 0 }
const finished = event(4, 'turn.completed', { result: report, usage })
const listing = { sessionId, title, channelId: 'fracta', turnCount: 1, running: false }
const ignore = async () => {}

function setup(t: TestContext) {
  const state = {
    events: [finished],
    done: { status: 'finished' } as TurnOutcome,
    starts: [] as number[],
    cancelled: false,
    ended: false,
    sends: [] as { message: string; options?: SendMessageOptions }[],
    tags: [] as ArtifactTagInput[],
    calls: [] as unknown[],
    read: { status: 'success', value: { content: 'See you Monday!', fileSize: 15 } } as unknown,
    files: [{ name: 'answer.md' }],
    tool: {} as Partial<ToolCallOutcome>,
    requests: [] as string[],
    sessions: [listing],
    cost: { sessionId, source: 'catalog', costUsd: 0.012 } as unknown
  }
  const handle: ChannelSession = {
    id: sessionId,
    isNew: true,
    continuationToken: null,
    setContinuationToken: ignore,
    info: { id: sessionId, channelId: 'fracta', title, mode: 'chat', auth: null },
    waitForCompletion: async () => state.done,
    async getEventStream({ startIndex = 0 } = {}) {
      state.starts.push(startIndex)
      return new ReadableStream({
        start(controller) {
          const bytes = Buffer.from(state.events.map((e) => JSON.stringify(e) + '\n').join(''))
          const cut = bytes.indexOf('€') + 2
          controller.enqueue(bytes.subarray(0, cut))
          controller.enqueue(bytes.subarray(cut))
          if (state.ended) controller.close()
        },
        cancel() {
          state.cancelled = true
        }
      })
    }
  }
  const args = {
    async send(message: string, options?: SendMessageOptions) {
      state.sends.push({ message, options })
      return handle
    },
    getSession: async (id: string) => (id === sessionId ? handle : null),
    async callTool(toolName: string, input: unknown, options: unknown) {
      state.calls.push({ toolName, input, options })
      const result =
        toolName === 'LS'
          ? { status: 'success', value: { directoryTreeRoot: { childrenFiles: state.files } } }
          : state.read
      return { toolName, sessionId, result, isError: false, durationMs: 1, callId: 'c', ...state.tool }
    },
    artifacts: {
      async tag(data: ArtifactTagInput) {
        state.tags.push(data)
      }
    }
  } as unknown as ChannelHandlerArgs
  const url = 'http://127.0.0.1:3000'
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer local-test')
    assert.equal(options.redirect, 'error')
    state.requests.push(options.method + ' ' + path.slice(url.length))
    switch (path) {
      case url + '/v1/sessions':
        return Response.json({ sessions: state.sessions })
      case url + '/v1/session/s-123/events?format=json':
        return Response.json({ sessionId, events: state.events })
      case url + '/v1/session/s-123/stop':
        return Response.json({ ok: true, interrupted: false })
      case url + '/v1/session/s-123/cost':
        return Response.json(state.cost)
      default:
        throw Error('Unexpected SDK request')
    }
  })
  return { state, driver: new GrokDriver(args, url, 'local-test') }
}

test('tool activity names only recognized actions and omits private arguments and results', async (t) => {
  const { driver, state } = setup(t)
  const session = await driver.open(job)
  state.events = [
    event(0, 'reasoning.appended', { text: 'private thoughts' }),
    event(1, 'actions.requested', {
      calls: [
        { toolName: 'WebSearch', args: { query: 'private query' } },
        { toolName: 'webSearch' },
        { toolName: 'private-tool' },
        { toolName: 'WebFetch', args: { url: 'private URL' } }
      ]
    }),
    event(2, 'actions.completed', { results: [{ output: 'private result' }] }),
    event(3, 'actions.requested', { calls: [{ toolName: 'Write', args: { contents: 'private draft' } }] }),
    finished
  ]
  const events: TurnEvent[] = []
  await session.wait(0, async (e) => {
    events.push(e)
  })
  assert.deepEqual(events, [
    { type: 'tool', index: 1, turnId: 'turn_1', actions: ['search the web', 'open a web page'] },
    { type: 'tool', index: 3, turnId: 'turn_1', actions: ['write a file'] }
  ])
})

test('fresh worker uses declared inputs, relays ordered progress and reads only its own outputs', async (t) => {
  const { driver, state } = setup(t)
  const session = await driver.open(job)
  const [{ message, options }] = state.sends
  assert.deepEqual(options, { title, workspaceFiles: { 'context.txt': 'Meet on Monday.' } })
  const { role, files: _files, ...details } = job
  const { guide, ...request } = JSON.parse(message)
  assert.match(guide, /webSearch and webFetch/)
  assert.match(guide, /svg code block/)
  assert.deepEqual(request, { role, replySchema: z.toJSONSchema(responses.worker), job: details })
  state.events = [
    event(0, 'turn.queued'),
    event(1, 'turn.started'),
    event(1, 'turn.started'),
    event(2, 'actions.requested', { calls: [{ args: 'private' }] }),
    finished,
    event(5, 'session.waiting')
  ]
  state.done = { status: 'finished', result: report, usage }
  const events: TurnEvent[] = []
  const result = await session.wait(0, async (e) => {
    events.push(e)
  })
  assert.deepEqual(
    events,
    ['queued', 'started', 'tool'].map((type, index) => ({ type, index, turnId: 'turn_1' }))
  )
  assert.deepEqual(result, {
    status: 'completed',
    text: report,
    files: { 'answer.md': 'See you Monday!' },
    usage: { tokens: 24, cost: 0.012 }
  })
  assert.equal(state.cancelled, true)
  assert.deepEqual(state.calls, [
    { toolName: 'LS', input: { path: '.' }, options: { sessionId } },
    { toolName: 'Read', input: { path: 'answer.md' }, options: { sessionId } }
  ])
})

test('a prompt without context starts a worker with an empty workspace', async (t) => {
  const { driver, state } = setup(t)
  const task = initialTask({ goal: 'Write a short greeting.' })
  await driver.open({ ...job, task })
  const [{ message, options }] = state.sends
  assert.deepEqual(options?.workspaceFiles, {})
  assert.equal(JSON.parse(message).job.task.goal, task.goal)
  assert.doesNotMatch(message, /Meet on Monday|private/)
})

test('decision roles have empty workspaces and fail on model tool use without dropping usage', async (t) => {
  const { driver, state } = setup(t)
  state.events = [event(1, 'actions.requested'), finished]
  for (const role of ['grader', 'planner', 'reviewer'] as const) {
    const session = await driver.open({ ...job, role })
    const send = state.sends.at(-1)!
    assert.deepEqual(send.options?.workspaceFiles, {})
    assert.doesNotMatch(send.message, /private|Meet on Monday/)
    assert.deepEqual(JSON.parse(send.message).replySchema, z.toJSONSchema(roleSchema(role, job.task)))
    const result = await session.wait(0, ignore)
    assert.equal(result.status, 'failed')
    assert.equal(result.usage?.tokens, 24)
  }
  assert.deepEqual(state.calls, [])
})

test('recovery uses the owned prompt, saved index and terminal bytes even after the SDK forgets its outcome', async (t) => {
  const { driver, state } = setup(t)
  const grader: Job = { ...job, role: 'grader' }
  await driver.open(grader)
  const text = '{"decision":"split","evidence":"€"}'
  state.events = [
    event(0, 'message.received', { text: state.sends[0].message }),
    event(1, 'turn.queued'),
    event(2, 'turn.started'),
    event(3, 'turn.completed', { result: text, usage })
  ]
  state.cost = { sessionId, source: 'unavailable', costUsd: 0 }
  const recovered = await driver.recover(grader)
  assert.ok(recovered)
  const progress: TurnEvent[] = []
  const result = await recovered.wait(2, async (e) => {
    progress.push(e)
  })
  assert.deepEqual(state.starts, [2])
  assert.deepEqual(progress, [{ type: 'started', index: 2, turnId: 'turn_1' }])
  assert.deepEqual(result, { status: 'completed', text, files: {}, usage: { tokens: 24, cost: null } })
  assert.equal(state.sends.length, 1)
  state.events[1] = event(1, 'actions.requested')
  const invalid = await driver.recover(grader, sessionId)
  assert.equal((await invalid!.wait(2, ignore)).status, 'failed')
})

test('ambiguous admissions, stale IDs and interrupted sessions cannot be adopted or resent', async (t) => {
  const { driver, state } = setup(t)
  state.sessions = [{ ...listing, channelId: 'other' }]
  assert.equal(await driver.recover(job), null)
  state.sessions = [listing, { ...listing, sessionId: 'other' }]
  await assert.rejects(driver.recover(job))
  state.sessions = [listing]
  await assert.rejects(driver.recover(job, 'wrong'))
  state.events = [event(0, 'message.received', { text: 'another job' }), finished]
  await assert.rejects(driver.recover(job))
  assert.equal(state.sends.length, 0)
  await driver.open(job)
  state.events = [event(0, 'message.received', { text: state.sends[0].message })]
  await assert.rejects(driver.recover(job))
})

test('a recorded cancellation overrides a restored empty outcome and preserves a billed zero', async (t) => {
  const { driver, state } = setup(t)
  const session = await driver.open(job)
  state.events = [event(1, 'turn.failed', { status: 'cancelled' })]
  state.done = { status: 'finished', usage }
  state.cost = { sessionId, source: 'usage', costUsd: 0 }
  assert.deepEqual(await session.wait(0, ignore), {
    status: 'cancelled',
    text: '',
    files: {},
    usage: { tokens: 24, cost: 0 }
  })
  assert.deepEqual(state.calls, [])
})

test('a late completion after stop retains its cost and skips output retrieval', async (t) => {
  const { driver, state } = setup(t)
  const session = await driver.open(job)
  await session.stop()
  assert.deepEqual(await session.wait(0, ignore), {
    status: 'cancelled',
    text: '',
    files: {},
    usage: { tokens: 24, cost: 0.012 }
  })
  assert.deepEqual(state.requests, ['POST /v1/session/s-123/stop', 'GET /v1/session/s-123/cost'])
  assert.deepEqual(state.calls, [])
})

test('unsafe filenames and oversized inputs fail before admission', async (t) => {
  const { driver, state } = setup(t)
  for (const artifact of ['../answer.md', 'AGENTS.md', '.cursor/rules']) {
    const unsafe = { ...job.task.outputs[0], artifact } as Job['task']['outputs'][number]
    await assert.rejects(driver.open({ ...job, task: { ...job.task, outputs: [unsafe] } }))
  }
  await assert.rejects(driver.open({ ...job, files: { 'context.txt': '€'.repeat(bytesLimit / 2) } }))
  assert.deepEqual(state.sends, [])
})

test('missing regular files, scratch workspaces, truncated reads and oversized UTF-8 fail closed', async (t) => {
  const { driver, state } = setup(t)
  const run = async () => {
    const result = await (await driver.open(job)).wait(0, ignore)
    assert.equal(result.status, 'failed')
    assert.deepEqual(result.files, {})
    assert.equal(result.usage?.cost, 0.012)
  }
  state.files = []
  await run()
  assert.equal(state.calls.length, 1)
  state.files = [{ name: 'answer.md' }]
  for (const tool of [{ scratchWorkspace: true as const }, { sessionId: 'other' }, { isError: true }]) {
    state.tool = tool
    await run()
  }
  state.tool = {}
  state.read = { status: 'success', value: { content: 'short', fileSize: 6 } }
  await run()
  state.read = { status: 'success', value: { content: '€'.repeat(11) } }
  await run()
})

test('a broken stream or foreign event never counts as completion', async (t) => {
  const { driver, state } = setup(t)
  state.ended = true
  state.events = [event(1, 'turn.started')]
  await assert.rejects((await driver.open(job)).wait(0, ignore))
  state.events = [{ ...finished, sessionId: 'wrong' }]
  await assert.rejects((await driver.open(job)).wait(0, ignore))
  assert.deepEqual(state.calls, [])
})

test('publication tags the exact bytes, MIME type, session and revision-specific identity', async (t) => {
  const { driver, state } = setup(t)
  const key = 'run/root/1/answer.md/abc'
  const data = { runId: 'run', nodeId: 'root', revision: 1, name: 'answer.md', digest: 'abc' }
  await driver.publish({ key, ...data, mime: 'text/markdown', content: '# Notes', sessionId })
  assert.deepEqual(state.tags, [
    {
      key,
      kind: 'output',
      title: 'answer.md',
      contents: '# Notes',
      contentType: 'text/markdown',
      sessionId,
      data
    }
  ])
})

test('a missing declared worker input prevents admission', async (t) => {
  const { driver, state } = setup(t)
  await assert.rejects(driver.open({ ...job, files: {} }), /Missing worker input/)
  assert.equal(state.sends.length, 0)
})

test('native SDK file tools round-trip an output and isolate a second workspace without a model', async () => {
  const { createFileSystemTools, tempFs } = await import('@cursor/sdk')
  const first = createFileSystemTools(tempFs())
  const second = createFileSystemTools(tempFs())
  const path = 'answer.md'
  const fileText = '# Notes'
  assert.equal((await first.Write.execute({ path, fileText })).result?.status, 'success')
  const read = (await first.Read.execute({ path })).result
  assert.equal(read?.status, 'success')
  if (read?.status === 'success') assert.equal(read.value.content, fileText)
  assert.equal((await second.Read.execute({ path })).result?.status, 'error')
})
