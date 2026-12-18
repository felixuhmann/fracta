import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Coordinator } from '../src/coordinator.ts'
import { TurnQueue } from '../src/queue.ts'
import { newRun, type Run } from '../src/state.ts'
import {
  reply,
  type Contract,
  type Driver,
  type Job,
  type Outcome,
  type Publication,
  type Session
} from '../src/contracts.ts'

const owner = 'test'
const prompt = {
  goal: 'Write a short memo about traffic.',
  context: 'Traffic peaked at 8 am.',
  model: 'grok-test'
}
const request = { goal: 'Write a welcome note.' }

function completed(value: unknown, files: Job['files'] = {}): Outcome {
  return { status: 'completed', text: JSON.stringify(value), files }
}
function answer(job: Job): Outcome {
  switch (job.role) {
    case 'grader':
      return completed({
        decision: 'ready',
        workstreams: ['Draft the document'],
        estimatedSeconds: 30,
        evidence: 'One short document fits.',
        estimatedBytes: 64
      })
    case 'reviewer':
      return completed({ approved: true, evidence: 'All requirements covered.' })
    case 'worker': {
      const name = job.task.outputs[0].artifact
      return completed({ report: 'Wrote ' + name }, { [name]: 'Draft by ' + job.task.id })
    }
    case 'planner':
      throw Error('Unexpected plan')
  }
}
function split(task: Contract): Contract[] {
  const part = { ...task.outputs[0], artifact: 'part-notes.md' }
  return [
    { ...task, id: 'notes', goal: 'Extract the main facts.', outputs: [part] },
    { ...task, id: 'memo', goal: 'Write a memo from the facts.', inputs: [{ ...part, from: 'notes' }] }
  ]
}
function planned(children: Contract[]) {
  return completed({ children, coverage: 'Extract facts then write.' })
}
function memo(job: Job) {
  if (job.role === 'grader' && job.task.id === 'root')
    return completed({ decision: 'split', evidence: 'Draft the findings first.' })
  if (job.role === 'planner') return planned(split(job.task))
  return answer(job)
}

function memory() {
  const records = new Map<string, Run>()
  return {
    records,
    async load() {
      return structuredClone([...records.values()])
    },
    async save(run: Run) {
      records.set(run.id, structuredClone(run))
    }
  }
}
function setup(
  respond: (job: Job) => Outcome = answer,
  delay: number | ((job: Job) => number) = 1,
  timeout?: number
) {
  const jobs: Job[] = []
  const published: Publication[] = []
  const store = memory()
  const queue = new TurnQueue()
  const driver: Driver = {
    async open(job, { running }) {
      return queue.submit(running, async (signal) => {
        jobs.push(job)
        await sleep(typeof delay === 'number' ? delay : delay(job), undefined, { signal })
        return respond(job)
      })
    },
    async recover() {
      return null
    },
    async publish(file) {
      published.push(file)
    }
  }
  const c = new Coordinator(driver, store, timeout)
  return { c, jobs, published, store, driver }
}
async function until(c: Coordinator, id: string, status: string) {
  for (let i = 0; i < 500; i++) {
    const run = c.get(owner, id)
    if (run.status === status) return run
    await sleep(3)
  }
  assert.fail(JSON.stringify(c.get(owner, id)))
}
function transcript(run: Pick<Run, 'events'>, nodeId = 'root') {
  return run.events.flatMap(({ trace }) => (trace?.nodeId === nodeId ? [trace] : []))
}
test('the live event cursor replays the same node turns as the snapshot', async () => {
  const live: Run['events'] = []
  let toolDuringTurn = false
  const c = new Coordinator(
    {
      async open(job) {
        return {
          id: 'private-session',
          async wait(_, emit) {
            await emit({ type: 'queued', index: 0 })
            await emit({ type: 'started', index: 1, turnId: 'private-turn' })
            if (job.role === 'worker') {
              await emit({ type: 'tool', index: 2, actions: ['search the web'] })
              await emit({ type: 'tool', index: 2 })
              toolDuringTurn = live.at(-1)?.trace?.kind === 'tool'
              await emit({ type: 'progress', index: 3, bytes: 42 })
              await emit({ type: 'progress', index: 3, bytes: 60 })
              await emit({ type: 'progress', index: 4, bytes: 12 })
              await emit({ type: 'progress', index: 5, bytes: Number.NaN })
            }
            return answer(job)
          },
          async stop() {}
        }
      },
      async recover() {
        return null
      },
      async publish() {}
    },
    memory()
  )
  c.subscribe((run) => live.push(...structuredClone(run.events.slice(live.length))))
  const { id } = await c.create(owner, request)
  const done = await until(c, id, 'completed')
  assert.equal(toolDuringTurn, true)
  assert.deepEqual(live, done.events)
  assert.deepEqual(
    live.map((e) => e.id),
    Array.from({ length: done.revision }, (_, i) => i + 1)
  )
  assert.deepEqual(
    transcript(done).map(({ role, kind, revision }) => [role, kind, revision]),
    [
      ['grader', 'start', 1],
      ['grader', 'reply', 1],
      ['worker', 'start', 1],
      ['worker', 'tool', 1],
      ['worker', 'reply', 1],
      ['reviewer', 'start', 1],
      ['reviewer', 'reply', 1],
      ['orchestrator', 'notice', 1]
    ]
  )
  const worker = live.find((e) => e.trace?.role === 'worker' && e.trace.kind === 'start')!
  assert.deepEqual(
    live.flatMap((e) => e.progress ?? []),
    [{ startId: worker.id, bytes: 42 }]
  )
  const traces = transcript(done)
  assert.match(traces[0].text, /Checking the inputs/)
  assert.match(traces[2].text, /Writing answer.md/)
  assert.match(traces[5].text, /Checking the answer/)
  assert.match(traces[1].text, /ready.*One short document/i)
  assert.match(traces[3].text, /search the web/)
  assert.match(traces[4].text, /Wrote answer.md/)
  assert.match(traces[6].text, /approved the answer/i)
  assert.match(traces[7].text, /verified.*answer.md/i)
  assert.doesNotMatch(JSON.stringify(live), /private-session|private-turn|Draft by root|sessionId/)
})
test('a ready root uses a fresh worker and exposes only a verified, owned result', async () => {
  const { c, jobs, published } = setup()
  const { id } = await c.create(owner, request)
  const done = await until(c, id, 'completed')
  assert.deepEqual(
    jobs.map((j) => j.role),
    ['grader', 'worker', 'reviewer']
  )
  assert.deepEqual(jobs[0].files, {})
  assert.equal(done.starts, 3)
  assert.equal(done.nodes.length, 1)
  assert.equal(done.cost, null)
  const { key } = published[0]
  assert.equal(c.download(owner, id, key).content, 'Draft by root')
  assert.equal(published[0].mime, 'text/markdown')
  assert.deepEqual(jobs[2].candidate, { goal: request.goal, answer: 'Draft by root', context: undefined })
  assert.throws(() => c.download('stranger', id, key))
  assert.throws(() => c.get('stranger', id))
  assert.throws(() => reply('worker', '{}'))
  assert.throws(() => reply('grader', '{'))
  assert.throws(() => reply('grader', ' '.repeat(32769)))
})
test('a size estimate alone cannot authorize a worker', async () => {
  const { c, jobs } = setup((job) =>
    job.role === 'grader'
      ? completed({ decision: 'ready', evidence: 'One short document.', estimatedBytes: 64 })
      : answer(job)
  )
  const { id } = await c.create(owner, request)
  const paused = await until(c, id, 'paused')
  assert.match(paused.reason!, /Invalid grader/)
  assert.ok(jobs.every((job) => job.role === 'grader'))
})
test('a short deliverable still needs a plan for independent work or an exceeded limit', async () => {
  const grade = {
    decision: 'ready',
    evidence: 'One short memo.',
    workstreams: ['Estimate demand'],
    estimatedBytes: 64,
    estimatedSeconds: 30
  }
  for (const [assessment, reason] of [
    [{ workstreams: ['Estimate demand', 'Audit capacity'] }, /Estimate demand.*Audit capacity/],
    [{ estimatedSeconds: 31 }, /31.*30/],
    [{ estimatedBytes: 65 }, /65.*64/]
  ] as const) {
    const { c, jobs } = setup((job) =>
      job.role === 'grader' && job.task.id === 'root' ? completed({ ...grade, ...assessment }) : memo(job)
    )
    const { id } = await c.create(owner, {
      goal: 'Forecast demand and audit capacity. Summarize the findings in a short memo.',
      limits: { turnSeconds: 30, maxBytes: 64 }
    })
    const done = await until(c, id, 'completed')
    assert.deepEqual(
      jobs.slice(0, 3).map((job) => job.role),
      ['grader', 'planner', 'reviewer']
    )
    assert.match(jobs[1].evidence!, reason)
    assert.ok(transcript(done).some((t) => t.role === 'orchestrator' && reason.test(t.text)))
    assert.equal(done.nodes.length, 3)
  }
})
test('the transcript distinguishes a grader decision from a forced split', async () => {
  const { c } = setup()
  const { id } = await c.create(owner, { ...request, limits: { maxBytes: 32, depth: 0 } })
  const turns = transcript(await until(c, id, 'paused'))
  assert.ok(turns.some((t) => t.role === 'grader' && /Ready for one worker/.test(t.text)))
  assert.ok(
    turns.some((t) => t.role === 'orchestrator' && /Splitting the task.*64 bytes.*32 byte/.test(t.text))
  )
})
test('reject incompatible schemas before descent and bind verified bytes only', async () => {
  const { c, jobs, published, store } = setup((job) => {
    if (job.role === 'planner' && job.revision === 1) {
      const children = split(job.task)
      children[1].inputs[0].schema = 'text-v1'
      return planned(children)
    }
    return memo(job)
  })
  const { id } = await c.create(owner, prompt)
  const done = await until(c, id, 'completed')
  assert.equal(done.starts, 9)
  assert.deepEqual(
    jobs.slice(0, 4).map((j) => j.role),
    ['grader', 'planner', 'planner', 'reviewer']
  )
  assert.match(jobs[2].feedback!, /mismatch/)
  const writer = jobs.find((j) => j.task.id === 'memo' && j.role === 'worker')!
  assert.deepEqual(writer.files, { 'part-notes.md': published.find((f) => f.nodeId === 'notes')!.content })
  assert.deepEqual(jobs.find((j) => j.task.id === 'notes' && j.role === 'worker')!.files, {
    'context.txt': prompt.context
  })
  assert.equal(done.nodes.length, 3)
  assert.equal(published.length, 3)
  assert.equal(store.records.get(id)!.history[0].revision, 1)
  assert.ok(done.events.some((e) => e.message.includes('waiting for input')))
  const root = transcript(done)
  const plans = root.filter((t) => t.role === 'planner' && t.kind === 'reply')
  assert.deepEqual(
    plans.map((t) => t.revision),
    [1, 2]
  )
  assert.match(plans[1].text, /Extract facts then write/)
  assert.match(plans[1].text, /notes, memo/)
  assert.ok(root.some((t) => t.role === 'orchestrator' && t.revision === 1 && /mismatch/.test(t.text)))
  assert.ok(root.some((t) => t.role === 'orchestrator' && t.revision === 2 && /approved/i.test(t.text)))
})
test('a missing reference is restored against the current revision without exposing its contents', async () => {
  const { c, store, jobs } = setup()
  const run = newRun(owner, prompt, 1)
  run.sources = {}
  await store.save(run)
  await c.restore()
  const blocked = await until(c, run.id, 'blocked')
  assert.match(blocked.nodes[0].question!, /context.txt/)
  await assert.rejects(c.resume(owner, run.id, { revision: 1, resolution: prompt.context }), /Stale/)
  await c.resume(owner, run.id, { revision: blocked.revision, resolution: prompt.context })
  const done = await until(c, run.id, 'completed')
  assert.equal(done.starts, 4)
  assert.equal(done.nodes[0].revision, 2)
  assert.equal(jobs[1].reference, prompt.context)
  assert.deepEqual(jobs[2].files, { 'context.txt': prompt.context })
  assert.equal(jobs[3].candidate?.context, prompt.context)
  assert.equal(transcript(done).find((t) => t.role === 'user')!.revision, 1)
  assert.doesNotMatch(JSON.stringify(done), /Traffic peaked/)
})
test('depth, node, minimum future cost and unavailable estimate pause before child admission', async () => {
  for (const [limits, reason] of [
    [{ depth: 0 }, /depth/],
    [{ nodes: 2 }, /Node/],
    [{ starts: 7 }, /1 more start/],
    [{ spending: 1 }, /estimate/]
  ] as const) {
    const { c } = setup(memo)
    const { id } = await c.create(owner, { ...prompt, limits })
    const r = await until(c, id, 'paused')
    assert.match(r.reason!, reason)
    assert.equal(r.nodes.length, 1)
    assert.ok(!r.nodes[0].approved)
  }
})
test('a failed turn passes its real reason to the retry', async () => {
  const { c, jobs } = setup(() => ({
    status: 'failed',
    text: '',
    files: {},
    error: 'Invalid grader JSON: evidence: too long'
  }))
  const { id } = await c.create(owner, request)
  await until(c, id, 'paused')
  assert.match(jobs[1].feedback!, /evidence: too long/)
  assert.doesNotMatch(jobs[1].feedback!, /disallowed tools/)
})
test('malformed JSON retries once and repeated failure pauses without a repair', async () => {
  const { c, jobs } = setup(() => ({ status: 'completed', text: 'no', files: {} }))
  const { id } = await c.create(owner, { ...request, limits: { retries: 1 } })
  const paused = await until(c, id, 'paused')
  assert.equal(paused.starts, 2)
  assert.match(jobs[1].feedback!, /Invalid grader/)
  assert.equal(paused.nodes[0].revision, 1)
  assert.deepEqual(
    transcript(paused).map((t) => t.kind),
    ['start', 'notice', 'start', 'notice']
  )
  assert.match(transcript(paused)[1].text, /retry/i)
})
test('a twelve-node document with five splits needs thirty starts including answer review', async () => {
  const branches: Record<string, string[]> = {
    root: ['research', 'outline', 'memo'],
    research: ['facts', 'summary'],
    outline: ['themes', 'structure'],
    facts: ['sources', 'findings'],
    themes: ['topics', 'priorities']
  }
  const { c, jobs } = setup((job) => {
    const { task, role } = job
    const ids = branches[task.id]
    if (!ids) return answer(job)
    if (role === 'grader') return completed({ decision: 'split', evidence: 'Divide the work.' })
    if (role !== 'planner') return answer(job)
    const parts = ids.slice(0, -1).map((id) => ({
      ...task,
      id,
      goal: 'Prepare ' + id,
      outputs: [{ ...task.outputs[0], artifact: 'part-' + id + '.md' }]
    }))
    const id = ids.at(-1)!
    return planned([
      ...parts,
      {
        ...task,
        id,
        goal: 'Combine the parts into ' + id,
        inputs: parts.map((part) => ({ ...part.outputs[0], from: part.id }))
      }
    ])
  })
  const { id } = await c.create(owner, { ...prompt, limits: { starts: 30 } })
  const done = await until(c, id, 'completed')
  assert.equal(done.nodes.length, 12)
  assert.equal(jobs.filter((job) => job.role === 'planner').length, 5)
  assert.equal(jobs.filter((job) => job.candidate).length, 1)
  assert.equal(done.starts, 30)
})
test('40 starts count across resumptions and the 41st is refused', async () => {
  const { c, jobs } = setup(() => ({ status: 'failed', text: '', files: {} }))
  const { id } = await c.create(owner, { ...request, limits: { starts: 40, retries: 1 } })
  for (let starts = 2; starts <= 40; starts += 2) {
    const r = await until(c, id, 'paused')
    assert.equal(r.starts, starts)
    await c.resume(owner, id, { revision: r.revision, resolution: 'Retry the failed turn' })
  }
  assert.match(c.get(owner, id).reason!, /No session/)
  assert.equal(jobs.length, 40)
})
test('a local check failure corrects only the writer and preserves the verified notes', async () => {
  const { c, jobs, published } = setup((job) => {
    if (job.role === 'worker' && job.task.id === 'memo' && job.revision === 1)
      return completed({ report: 'Done' }, { 'answer.md': '' })
    return memo(job)
  })
  const { id } = await c.create(owner, prompt)
  await until(c, id, 'completed')
  assert.equal(jobs.filter((j) => j.task.id === 'notes' && j.role === 'worker').length, 1)
  assert.equal(published.find((f) => f.nodeId === 'memo')!.revision, 2)
  assert.match(jobs.find((j) => j.task.id === 'memo' && j.revision === 2)!.feedback!, /answer.md/)
})
test('reviewer objections require another independent review', async () => {
  const { c, jobs } = setup((job) => {
    if (job.role === 'reviewer' && job.revision === 1 && job.task.id === 'root')
      return completed({ approved: false, evidence: 'Missing context' })
    return memo(job)
  })
  const { id } = await c.create(owner, prompt)
  await until(c, id, 'completed')
  assert.deepEqual(
    jobs.slice(0, 5).map((j) => j.role),
    ['grader', 'planner', 'reviewer', 'planner', 'reviewer']
  )
  assert.match(jobs[3].feedback!, /context/)
  const reviews = transcript(c.get(owner, id)).filter((t) => t.role === 'reviewer' && t.kind === 'reply')
  assert.match(reviews[0].text, /rejected.*Missing context/i)
  assert.match(reviews[1].text, /approved/i)
  assert.deepEqual(
    reviews.map((t) => t.revision),
    [1, 2]
  )
})
test('two turns run, two queue, and a fifth waits outside the SDK. Queued cancellation is final', async () => {
  const { c } = setup(answer, 75)
  const limits = { running: 2, outstanding: 4 }
  const runs = await Promise.all(Array.from({ length: 5 }, () => c.create(owner, { ...request, limits })))
  await sleep(10)
  const states = runs.map((r) => c.get(owner, r.id))
  assert.deepEqual(
    states.map((s) => s.nodes[0].status),
    ['running', 'running', 'queued', 'queued', 'ready']
  )
  assert.equal(states[4].starts, 0)
  await c.cancel(owner, runs[2].id)
  await c.cancel(owner, runs[0].id)
  await until(c, runs[4].id, 'completed')
  for (const i of [0, 2]) {
    const cancelled = c.get(owner, runs[i].id)
    assert.equal(cancelled.starts, 1)
    assert.equal(cancelled.status, 'cancelled')
    assert.deepEqual(cancelled.nodes[0].outputs, [])
  }
})
test('an uncertain admission holds its reservation until reconciled on restart', async () => {
  const store = memory()
  let count = 0
  const driver: Driver = {
    async open() {
      count++
      throw Error('Connection dropped')
    },
    async recover() {
      return null
    },
    async publish() {}
  }
  const c = new Coordinator(driver, store)
  const { id } = await c.create(owner, request)
  const paused = await until(c, id, 'paused')
  assert.equal(paused.reserved, 1)
  await assert.rejects(c.resume(owner, id, { revision: paused.revision, resolution: 'Retry' }), /uncertain/)
  await new Coordinator(driver, store).restore()
  assert.equal(count, 1)
})
test('an opening session cancelled before admission stops on arrival and late success counts once', async () => {
  const opening = Promise.withResolvers<Session>()
  let stopped = 0
  const c = new Coordinator(
    {
      open: () => opening.promise,
      async recover() {
        return null
      },
      async publish() {
        assert.fail()
      }
    },
    memory()
  )
  const { id } = await c.create(owner, request)
  await c.cancel(owner, id)
  opening.resolve({
    id: 'late',
    async stop() {
      stopped++
    },
    async wait(_, emit) {
      await emit({ index: 0, type: 'started' })
      await emit({ index: 1, type: 'tool' })
      await emit({ index: 2, type: 'progress', bytes: 123 })
      return {
        status: 'completed',
        text: JSON.stringify({ decision: 'split', evidence: 'revoked response' }),
        files: {},
        usage: { tokens: 50, cost: 0.2 }
      }
    }
  })
  await sleep(10)
  const r = await c.cancel(owner, id)
  assert.equal(stopped, 1)
  assert.equal(r.tokens, 50)
  assert.equal(r.cost, 0.2)
  assert.equal(r.status, 'cancelled')
  assert.deepEqual(r.nodes[0].outputs, [])
  assert.deepEqual(
    transcript(r).map((t) => t.kind),
    ['notice']
  )
  assert.match(transcript(r)[0].text, /cancelled/i)
  assert.doesNotMatch(JSON.stringify(r.events), /revoked response|progress/)
})
test('a running timeout stops the session and pauses without retry', async () => {
  const { c } = setup(answer, 60, 10)
  const { id } = await c.create(owner, request)
  const paused = await until(c, id, 'paused')
  assert.match(paused.reason!, /running timed out/)
  await sleep(70)
  assert.equal(c.get(owner, id).starts, 1)
})
test('explicit resume regrades a timed-out worker with the old deadline and new limits', async () => {
  const { c, jobs } = setup(
    (job) => (job.revision === 1 && job.task.id === 'root' ? answer(job) : memo(job)),
    (job) => (job.task.id === 'root' && job.role === 'worker' && job.revision === 1 ? 1000 : 1),
    100
  )
  const { id } = await c.create(owner, { ...prompt, limits: { turnSeconds: 300 } })
  const paused = await until(c, id, 'paused')
  assert.deepEqual(
    jobs.map((job) => job.role),
    ['grader', 'worker']
  )
  await c.resume(owner, id, { revision: paused.revision, limits: { turnSeconds: 450 } })
  const done = await until(c, id, 'completed')
  assert.equal(jobs[2].role, 'grader')
  assert.match(jobs[2].feedback!, /timed out.*300/)
  assert.equal(jobs[2].turnSeconds, 450)
  assert.equal(jobs[3].role, 'planner')
  assert.equal(done.nodes.length, 3)
})
test('saved worker timeouts preserve correction feedback and only regrade work that ran', async () => {
  for (const phase of ['running', 'queued']) {
    const { c, jobs, store } = setup()
    const run = newRun(owner, request, 1)
    run.status = 'paused'
    run.reason = `root ${phase} timed out. Resume explicitly.`
    const root = run.nodes.root
    root.status = 'paused'
    root.role = 'worker'
    root.feedback = 'Include the date.'
    await store.save(run)
    await c.restore()
    assert.equal(c.get(owner, run.id).status, 'paused')
    assert.equal(jobs.length, 0)
    await c.resume(owner, run.id, { revision: run.revision, resolution: 'Continue.' })
    await until(c, run.id, 'completed')
    assert.equal(jobs[0].role, phase === 'running' ? 'grader' : 'worker')
    assert.match(jobs[0].feedback!, /Include the date/)
    assert.deepEqual(jobs[0].clarifications, ['Continue.'])
  }
})
test('raising one limit reuses the proposed plan and preserves other limits', async () => {
  const { c, jobs } = setup(memo)
  const { id } = await c.create(owner, { ...prompt, limits: { starts: 7, nodes: 6 } })
  const paused = await until(c, id, 'paused')
  await c.resume(owner, id, { revision: paused.revision, limits: { starts: 8 } })
  const done = await until(c, id, 'completed')
  assert.equal(done.limits.nodes, 6)
  assert.equal(jobs.filter((j) => j.task.id === 'root' && j.role === 'planner').length, 1)
})
test('reopening the shared split re-reviews changed contracts and retains unaffected notes', async () => {
  const { c, jobs } = setup((job) => {
    if (job.role === 'planner' && job.revision > 1) {
      const children = split(job.task)
      children[1].goal = 'Write a shorter memo using the same notes.'
      return planned(children)
    }
    return memo(job)
  })
  const { id } = await c.create(owner, prompt)
  const done = await until(c, id, 'completed')
  const original = done.nodes.find((n) => n.id === 'memo')!.outputs[0]
  await c.resume(owner, id, {
    revision: done.revision,
    affected: ['notes', 'memo'],
    resolution: 'Shorten the memo'
  })
  assert.throws(() => c.download(owner, id, original.key))
  const updated = await until(c, id, 'completed')
  assert.equal(updated.nodes[0].revision, 2)
  assert.equal(updated.nodes.find((n) => n.id === 'memo')!.revision, 2)
  assert.equal(jobs.filter((j) => j.task.id === 'root' && j.role === 'reviewer').length, 2)
  assert.equal(jobs.filter((j) => j.task.id === 'notes' && j.role === 'worker').length, 1)
  assert.throws(() => c.download(owner, id, original.key))
})
test('a replayed terminal snapshot is never readmitted or published twice', async () => {
  const { c, store } = setup()
  const { id } = await c.create(owner, request)
  await until(c, id, 'completed')
  const restored = new Coordinator(
    {
      async open() {
        assert.fail()
      },
      async recover() {
        assert.fail()
      },
      async publish() {
        assert.fail()
      }
    },
    store
  )
  await restored.restore()
  assert.deepEqual(restored.get(owner, id), c.get(owner, id))
})
test('resuming an older document keeps its untraced events and continues its cursor', async () => {
  const { c, store, driver } = setup()
  const { id } = await c.create(owner, { ...request, limits: { starts: 1 } })
  const paused = await until(c, id, 'paused')
  const legacy = paused.events.map(({ id, time, message }) => ({ id, time, message }))
  store.records.get(id)!.events = legacy
  const restored = new Coordinator(driver, store)
  await restored.restore()
  await restored.resume(owner, id, { revision: paused.revision, limits: { starts: 3 } })
  const done = await until(restored, id, 'completed')
  assert.deepEqual(done.events.slice(0, paused.revision), legacy)
  assert.equal(done.events[paused.revision].id, paused.revision + 1)
  assert.equal(done.events[paused.revision].trace?.role, 'user')
})
test('list returns only owned document summaries ordered by the last event', async () => {
  const { c, store, driver } = setup()
  const first = await c.create(owner, prompt)
  const second = await c.create(owner, request)
  const other = await c.create('stranger', { goal: 'Private request' })
  await c.cancel('stranger', other.id)
  const done = await until(c, first.id, 'completed')
  const last = await until(c, second.id, 'completed')
  assert.deepEqual(
    c.list('stranger').map((run) => run.id),
    [other.id]
  )
  const older = store.records.get(first.id)!
  const newer = store.records.get(second.id)!
  older.events.at(-1)!.time = 100
  newer.events.at(-1)!.time = 200
  const legacy = structuredClone(older)
  legacy.id = 'legacy'
  legacy.nodes.root.task.checks = []
  legacy.status = 'running'
  legacy.attempts[0].phase = 'running'
  store.records.set(legacy.id, legacy)
  const restored = new Coordinator(driver, store)
  await restored.restore()
  assert.deepEqual(restored.list(owner), [
    { id: second.id, goal: request.goal, status: 'completed', revision: last.revision, updatedAt: 200 },
    { id: first.id, goal: prompt.goal, status: 'completed', revision: done.revision, updatedAt: 100 }
  ])
  assert.throws(() => restored.get(owner, legacy.id))
  assert.deepEqual(store.records.get(legacy.id), legacy)
})
test('changing a handoff regrades nested consumers and retains the independent outline', async () => {
  const { c, jobs } = setup((job) => {
    const { task, role } = job
    if (task.id === 'memo' && role === 'grader')
      return completed({ decision: 'split', evidence: 'Outline the memo first.' })
    if (role === 'planner' && task.id === 'memo') {
      const outline = { ...task.outputs[0], artifact: 'part-outline.md' }
      return planned([
        { ...task, id: 'outline', goal: 'Choose a structure.', inputs: [], outputs: [outline] },
        {
          ...task,
          id: 'draft',
          goal: 'Write from the outline and notes.',
          inputs: [...task.inputs, { ...outline, from: 'outline' }]
        }
      ])
    }
    if (role === 'planner' && job.revision > 1) {
      const children = split(task)
      children[0].outputs[0].artifact = 'part-summary.md'
      children[1].inputs[0].artifact = 'part-summary.md'
      return planned(children)
    }
    return memo(job)
  })
  const { id } = await c.create(owner, prompt)
  const before = await until(c, id, 'completed')
  assert.equal(before.starts, 13)
  await c.resume(owner, id, {
    revision: before.revision,
    affected: ['notes', 'draft'],
    resolution: 'Use a summary instead of raw notes.'
  })
  const after = await until(c, id, 'completed')
  const workerIds = jobs.filter((j) => j.role === 'worker').map((j) => j.task.id)
  assert.equal(workerIds.filter((id) => id === 'outline').length, 1)
  assert.equal(workerIds.filter((id) => id === 'draft').length, 2)
  assert.equal(workerIds.filter((id) => id === 'notes').length, 2)
  const drafts = jobs.filter((j) => j.task.id === 'draft' && j.role === 'worker')
  assert.ok(drafts[1].revision > drafts[0].revision)
  assert.deepEqual(drafts[1].files, {
    'part-summary.md': 'Draft by notes',
    'part-outline.md': 'Draft by outline'
  })
  assert.deepEqual(
    after.nodes.find((n) => n.id === 'outline')!.outputs,
    before.nodes.find((n) => n.id === 'outline')!.outputs
  )
})

test('private reference, credentials and candidate text stay out of public replies and correction paths', async () => {
  const context = 'Confidential data in the reference.'
  const draft = 'Unpublished draft text.'
  const { c } = setup((job) => {
    if (job.role === 'grader')
      return completed({
        decision: 'ready',
        workstreams: ['Draft the document'],
        estimatedSeconds: 30,
        estimatedBytes: 32,
        evidence: 'Based on ' + context
      })
    if (job.role === 'worker') return completed({ report: 'Wrote ' + draft }, { 'answer.md': draft })
    return completed({ approved: false, evidence: 'Remove ' + draft })
  })
  const { id } = await c.create(owner, { ...prompt, context, limits: { revisions: 0 } })
  const paused = await until(c, id, 'paused')
  assert.ok(transcript(paused).some((t) => t.role === 'reviewer' && /rejected/i.test(t.text)))
  assert.doesNotMatch(JSON.stringify(paused), /Confidential data|Unpublished draft/)
})
test('a planner cannot expose credentials in a proposed node ID', async () => {
  const { c } = setup((job) => {
    if (job.role !== 'planner') return memo(job)
    const children = split(job.task)
    children[1].id = 'xai-123456789abcdef'
    return planned(children)
  })
  const { id } = await c.create(owner, { ...prompt, limits: { retries: 0 } })
  const paused = await until(c, id, 'paused')
  assert.doesNotMatch(JSON.stringify(paused), /123456789abcdef/)
  assert.equal(paused.nodes.length, 1)
})
test('an invalid output never produces a worker report and secret-like replies are withheld', async () => {
  const { c } = setup((job) => {
    if (job.role !== 'worker') return answer(job)
    if (job.revision === 1) return completed({ report: 'False success' }, { 'answer.md': '  ' })
    return completed({ report: 'Authorization: Bearer very-secret' }, answer(job).files)
  })
  const { id } = await c.create(owner, request)
  const done = await until(c, id, 'completed')
  assert.deepEqual(
    transcript(done)
      .filter((t) => t.role === 'worker' && t.kind === 'reply')
      .map((t) => t.revision),
    [2]
  )
  assert.doesNotMatch(JSON.stringify(done.events), /False success|very-secret/)
})
test('a free-form prompt can split, synthesize and repair an answer before publication', async () => {
  const { c, jobs, published } = setup((job) => {
    const { role, task, revision, candidate } = job
    if (role === 'reviewer')
      return completed({
        approved: !candidate || revision > 1,
        evidence: candidate && revision === 1 ? 'Include the time.' : 'Complete.'
      })
    if (role === 'worker') {
      const text =
        task.id === 'notes' ? '8 am' : revision === 1 ? 'No time given.' : 'Peak traffic was at 8 am.'
      return completed({ report: 'Done' }, { [task.outputs[0].artifact]: text })
    }
    return memo(job)
  })
  const { id } = await c.create(owner, { ...prompt, limits: { starts: 8, turnSeconds: 123 } })
  const paused = await until(c, id, 'paused')
  assert.equal(paused.starts, 8)
  assert.deepEqual(
    published.map((f) => f.name),
    ['part-notes.md']
  )
  assert.ok(jobs.every((j) => j.turnSeconds === 123))
  assert.equal(jobs[0].reference, prompt.context)
  assert.equal(jobs[1].reference, prompt.context)
  assert.deepEqual(jobs.at(-1)?.candidate, {
    goal: prompt.goal,
    context: prompt.context,
    answer: 'No time given.'
  })
  await c.resume(owner, id, { revision: paused.revision, limits: { starts: 10 } })
  const done = await until(c, id, 'completed')
  const repaired = jobs.at(-2)!
  assert.equal(repaired.task.id, 'memo')
  assert.equal(repaired.feedback, 'Include the time.')
  assert.deepEqual(repaired.files, { 'part-notes.md': '8 am' })
  assert.equal(done.starts, 10)
  assert.equal(done.nodes.length, 3)
  assert.equal(c.download(owner, id, done.nodes[0].outputs[0].key).content, 'Peak traffic was at 8 am.')
  assert.ok(!published.some((f) => f.content === 'No time given.'))
})
test('a clarification reaches both the worker and the independent answer review', async () => {
  const { c, jobs } = setup((job) => {
    if (!job.clarifications)
      return completed({ decision: 'blocked', evidence: 'No audience given', question: 'Who is this for?' })
    if (job.role === 'worker') return completed({ report: 'Done' }, { 'answer.md': 'For the morning class.' })
    return answer(job)
  })
  const { id } = await c.create(owner, prompt)
  const paused = await until(c, id, 'paused')
  assert.match(paused.reason!, /Who is this for/)
  await c.resume(owner, id, { revision: paused.revision, resolution: 'The morning class' })
  const done = await until(c, id, 'completed')
  const turns = transcript(done)
  assert.match(turns[1].text, /No audience given.*Who is this for/)
  assert.equal(turns[3].role, 'user')
  assert.match(turns[3].text, /The morning class/)
  assert.equal(turns[4].revision, 2)
  assert.deepEqual(
    jobs.slice(1).map((j) => j.role),
    ['grader', 'worker', 'reviewer']
  )
  for (const job of jobs.slice(1)) assert.deepEqual(job.clarifications, ['The morning class'])
})
test('zero retries stops at the first invalid response', async () => {
  const { c } = setup(() => completed({ invalid: true }))
  const { id } = await c.create(owner, { ...prompt, limits: { retries: 0 } })
  assert.equal((await until(c, id, 'paused')).starts, 1)
})
test('configured running and outstanding limits leave excess work in the tree', async () => {
  const { c } = setup(answer, 100)
  const runs = await Promise.all(
    Array.from({ length: 3 }, () => c.create(owner, { ...request, limits: { running: 1, outstanding: 2 } }))
  )
  await sleep(10)
  assert.deepEqual(
    runs.map((r) => c.get(owner, r.id).nodes[0].status),
    ['running', 'queued', 'ready']
  )
  await Promise.all(runs.map((r) => c.cancel(owner, r.id)))
})
test('an interrupted xAI turn counts once and waits for explicit resume after a restart', async () => {
  const { c: original, store } = setup(answer, 80)
  const { id } = await original.create(owner, prompt)
  await sleep(10)
  const saved = memory()
  await saved.save(store.records.get(id)!)
  await original.cancel(owner, id)
  const restored = new Coordinator(setup().driver, saved)
  await restored.restore()
  const paused = restored.get(owner, id)
  assert.equal(paused.status, 'paused')
  assert.equal(paused.starts, 1)
  assert.equal(paused.cost, null)
  assert.match(paused.reason!, /may have been billed/)
  await restored.resume(owner, id, { revision: paused.revision, resolution: 'Retry' })
  assert.equal((await until(restored, id, 'completed')).starts, 4)
})
