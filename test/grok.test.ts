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
import { bytesLimit, responses, type Job, type TurnEvent } from '../src/contracts.ts'
import { GrokDriver, message } from '../src/grok.ts'

const sessionId = 's-123'
const title = 'run.root.1.worker.1'
const job: Job = {
  role: 'worker',
  title,
  revision: 1,
  maxBytes: 32,
  missing: [],
  files: { 'numbers.json': '[3,7]', 'fixture.json': 'private' },
  task: {
    id: 'root',
    goal: 'Find the maximum',
    inputs: [{ from: 'source', artifact: 'numbers.json', schema: 'numbers-v1', timeUnit: 'none' }],
    outputs: [{ artifact: 'result.json', schema: 'maximum-v1', timeUnit: 'none' }],
    checks: ['maximum']
  }
}
const event = (index: number, type: string, data: unknown = {}) => ({
  sessionId,
  turnId: 'turn_1',
  index,
  type,
  data
})
const report = '{"report":"Wrote result.json"}'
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
    read: { status: 'success', value: { content: '{"maximum":7}', fileSize: 13 } } as unknown,
    files: [{ name: 'result.json' }],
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

test('fresh worker uses declared inputs, relays ordered progress and reads only its own outputs', async (t) => {
  const { driver, state } = setup(t)
  const session = await driver.open(job)
  const [{ message, options }] = state.sends
  assert.deepEqual(options, { title, workspaceFiles: { 'numbers.json': '[3,7]' } })
  const { role, files, ...details } = job
  const { guide, ...request } = JSON.parse(message)
  assert.match(guide, /numbers.json/)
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
    files: { 'result.json': '{"maximum":7}' },
    usage: { tokens: 24, cost: 0.012 }
  })
  assert.equal(state.cancelled, true)
  assert.deepEqual(state.calls, [
    { toolName: 'LS', input: { path: '.' }, options: { sessionId } },
    { toolName: 'Read', input: { path: 'result.json' }, options: { sessionId } }
  ])
})

test('decision roles have empty workspaces and fail on model tool use without dropping usage', async (t) => {
  const { driver, state } = setup(t)
  state.events = [event(1, 'actions.requested'), finished]
  for (const role of ['grader', 'planner', 'reviewer'] as const) {
    const session = await driver.open({ ...job, role })
    const send = state.sends.at(-1)!
    assert.deepEqual(send.options?.workspaceFiles, {})
    assert.doesNotMatch(send.message, /private|\[3,7\]/)
    assert.deepEqual(JSON.parse(send.message).replySchema, z.toJSONSchema(responses[role]))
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
  for (const artifact of ['../result.json', 'AGENTS.md', '.cursor/rules']) {
    const unsafe = { ...job.task.outputs[0], artifact } as Job['task']['outputs'][number]
    await assert.rejects(driver.open({ ...job, task: { ...job.task, outputs: [unsafe] } }))
  }
  await assert.rejects(driver.open({ ...job, files: { 'numbers.json': '€'.repeat(bytesLimit / 2) } }))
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
  state.files = [{ name: 'result.json' }]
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
  const key = 'run/root/1/result.json/abc'
  const data = { runId: 'run', nodeId: 'root', revision: 1, name: 'result.json', digest: 'abc' }
  await driver.publish({ key, ...data, mime: 'application/json', content: '{}', sessionId })
  assert.deepEqual(state.tags, [
    {
      key,
      kind: 'output',
      title: 'result.json',
      contents: '{}',
      contentType: 'application/json',
      sessionId,
      data
    }
  ])
})

test('only an explicit display schema reference can omit its worker bytes', async (t) => {
  const { driver, state } = setup(t)
  await assert.rejects(driver.open({ ...job, files: {} }), /Missing worker input/)
  assert.equal(state.sends.length, 0)
})

test('native SDK file tools round-trip an output and isolate a second workspace without a model', async () => {
  const { createFileSystemTools, tempFs } = await import('@cursor/sdk')
  const first = createFileSystemTools(tempFs())
  const second = createFileSystemTools(tempFs())
  const path = 'result.json'
  const fileText = '{"maximum":42}'
  assert.equal((await first.Write.execute({ path, fileText })).result?.status, 'success')
  const read = (await first.Read.execute({ path })).result
  assert.equal(read?.status, 'success')
  if (read?.status === 'success') assert.equal(read.value.content, fileText)
  assert.equal((await second.Read.execute({ path })).result?.status, 'error')
})

test('document jobs tell SDK sessions about web research and inline SVG drawings', () => {
  const task = {
    ...job.task,
    outputs: [{ artifact: 'answer.md', schema: 'markdown-v1', timeUnit: 'none' }],
    checks: ['document']
  } as Job['task']
  const { guide } = JSON.parse(message({ ...job, task }))
  assert.match(guide, /webSearch and webFetch/)
  assert.match(guide, /svg code block/)
})
