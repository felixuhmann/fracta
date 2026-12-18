import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Coordinator } from '../src/coordinator.ts'
import { FixtureDriver, simulate } from '../src/fixture.ts'
import { firstPass, type Run } from '../src/state.ts'
import { dashboardPlan, telemetryPlan } from '../src/mission.ts'
import {
  reply,
  type Driver,
  type Job,
  type Outcome,
  type Publication,
  type Session
} from '../src/contracts.ts'

const owner = 'test'
const maximum = { goal: 'Find the maximum', numbers: [-2, 8, 3] }
const dashboard = { goal: 'Flight dashboard', csv: 'seconds,altitude_m,temp_c\n0,0,80\n2,33,82' }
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
  respond: (job: Job) => Outcome = simulate,
  delay = 1,
  voice?: {
    configured: boolean
    sync(run: Run): Promise<void>
    discuss(run: Run, onCall: (callId: string) => void): Promise<string | null>
    report?(run: Run, onReady: (joinUrl: string) => void): Promise<string | null>
  }
) {
  const jobs: Job[] = []
  const published: Publication[] = []
  const store = memory()
  const driver = new FixtureDriver(delay, (job) => {
    jobs.push(job)
    return respond(job)
  })
  const c = new Coordinator(
    {
      open: (job, admission) => driver.open(job, admission),
      recover: (job, id) => driver.recover(job, id),
      publish: async (f) => {
        published.push(f)
      }
    },
    store,
    undefined,
    undefined,
    voice
  )
  return { c, jobs, published, store }
}
async function until(c: Coordinator, id: string, status: string) {
  for (let i = 0; i < 500; i++) {
    const run = c.get(owner, id)
    if (run.status === status) return run
    await sleep(3)
  }
  assert.fail(JSON.stringify(c.get(owner, id)))
}
test('a ready root uses a fresh worker and exposes only a verified, owned result', async () => {
  const { c, jobs, published } = setup()
  const { id } = await c.create(owner, maximum)
  const done = await until(c, id, 'completed')
  assert.deepEqual(
    jobs.map((j) => j.role),
    ['grader', 'worker']
  )
  assert.deepEqual(jobs[0].files, {})
  assert.equal(done.starts, 2)
  assert.equal(done.nodes.length, 1)
  assert.equal(done.cost, null)
  const { key } = published[0]
  assert.equal(c.download(owner, id, key).content, '{"maximum":8}')
  assert.throws(() => c.download('stranger', id, key))
  assert.throws(() => c.get('stranger', id))
  assert.throws(() => reply('worker', '{}'))
  assert.throws(() => reply('grader', '{'))
  assert.throws(() => reply('grader', ' '.repeat(32769)))
})
test('reject incompatible units before descent, grade pending tasks and bind verified bytes only', async () => {
  const { c, jobs, published, store } = setup()
  const { id } = await c.create(owner, dashboard)
  const done = await until(c, id, 'completed')
  assert.equal(done.starts, 13)
  assert.deepEqual(
    jobs.slice(0, 4).map((j) => j.role),
    ['grader', 'planner', 'planner', 'reviewer']
  )
  assert.match(jobs[2].feedback!, /mismatch/)
  const analysis = jobs.find((j) => j.task.id === 'analyze' && j.role === 'worker')!
  assert.deepEqual(Object.keys(analysis.files), ['samples.json'])
  assert.equal(analysis.files['samples.json'], published.find((f) => f.nodeId === 'parse')!.content)
  assert.deepEqual(Object.keys(jobs.find((j) => j.task.id === 'display' && j.role === 'worker')!.files), [
    'fixture.json'
  ])
  assert.equal(done.nodes.length, 5)
  assert.equal(published.length, 5)
  assert.equal(store.records.get(id)!.history[0].revision, 1)
  assert.ok(done.events.some((e) => e.message.includes('waiting for input')))
})
test('missing source regrades against a version and retains spent starts', async () => {
  const { c } = setup()
  const { id } = await c.create(owner, { goal: maximum.goal, example: 'numbers' })
  const blocked = await until(c, id, 'blocked')
  await assert.rejects(c.resume(owner, id, { revision: 1, numbers: [9] }), /Stale/)
  await c.resume(owner, id, { revision: blocked.revision, numbers: [9] })
  const done = await until(c, id, 'completed')
  assert.equal(done.starts, 3)
  assert.equal(done.nodes[0].revision, 2)
})
test('depth, node, minimum future cost and unavailable estimate pause before child admission', async () => {
  for (const [limits, reason] of [
    [{ depth: 0 }, /depth/],
    [{ nodes: 2 }, /Node/],
    [{ starts: 6 }, /more starts/],
    [{ spending: 1 }, /estimate/]
  ] as const) {
    const { c } = setup()
    const { id } = await c.create(owner, { ...dashboard, limits })
    const r = await until(c, id, 'paused')
    assert.match(r.reason!, reason)
    assert.equal(r.nodes.length, 1)
    assert.ok(!r.nodes[0].approved)
  }
})
test('malformed JSON retries once and repeated failure pauses without a repair', async () => {
  const { c, jobs } = setup(() => ({ status: 'completed', text: 'no', files: {} }))
  const { id } = await c.create(owner, maximum)
  const paused = await until(c, id, 'paused')
  assert.equal(paused.starts, 2)
  assert.match(jobs[1].feedback!, /Invalid grader/)
  assert.equal(paused.nodes[0].revision, 1)
})
test('40 starts count across resumptions and the 41st is refused', async () => {
  assert.equal(firstPass(12, 5), 29)
  const { c, jobs } = setup(() => ({ status: 'failed', text: '', files: {} }))
  const { id } = await c.create(owner, maximum)
  for (let starts = 2; starts <= 40; starts += 2) {
    const r = await until(c, id, 'paused')
    assert.equal(r.starts, starts)
    await c.resume(owner, id, { revision: r.revision, resolution: 'Retry the failed turn' })
  }
  assert.match(c.get(owner, id).reason!, /No session/)
  assert.equal(jobs.length, 40)
})
test('local check failure corrects only its owner and preserves siblings', async () => {
  const { c, jobs, published } = setup((job) => {
    const result = simulate(job)
    if (job.role === 'worker' && job.task.id === 'parse' && job.revision === 1)
      result.files['samples.json'] = '[]'
    return result
  })
  const { id } = await c.create(owner, dashboard)
  await until(c, id, 'completed')
  assert.equal(jobs.filter((j) => j.task.id === 'display' && j.role === 'worker').length, 1)
  assert.equal(published.find((f) => f.nodeId === 'parse')!.revision, 2)
  assert.match(jobs.find((j) => j.task.id === 'parse' && j.revision === 2)!.feedback!, /preserve/)
})
test('reviewer objections require another independent review', async () => {
  const { c, jobs } = setup((job) => {
    if (job.role === 'planner' && job.task.id === 'root') return simulate({ ...job, feedback: 'correct' })
    if (job.role === 'reviewer' && job.revision === 1 && job.task.id === 'root')
      return {
        status: 'completed',
        text: JSON.stringify({ approved: false, evidence: 'Missing peak' }),
        files: {}
      }
    return simulate(job)
  })
  const { id } = await c.create(owner, dashboard)
  await until(c, id, 'completed')
  assert.deepEqual(
    jobs.slice(0, 5).map((j) => j.role),
    ['grader', 'planner', 'reviewer', 'planner', 'reviewer']
  )
  assert.match(jobs[3].feedback!, /peak/)
})
test('two turns run, two queue, and a fifth waits outside the SDK. Queued cancellation is final', async () => {
  const { c } = setup(simulate, 75)
  const runs = await Promise.all(Array.from({ length: 5 }, () => c.create(owner, maximum)))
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
  const { id } = await c.create(owner, maximum)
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
  const { id } = await c.create(owner, maximum)
  await c.cancel(owner, id)
  opening.resolve({
    id: 'late',
    async stop() {
      stopped++
    },
    async wait() {
      return {
        status: 'completed',
        text: '',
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
})
test('a running timeout stops the session and pauses without retry', async () => {
  const driver = new FixtureDriver(60)
  const c = new Coordinator(driver, memory(), 10)
  const { id } = await c.create(owner, maximum)
  const paused = await until(c, id, 'paused')
  assert.match(paused.reason!, /running timed out/)
  await sleep(70)
  assert.equal(c.get(owner, id).starts, 1)
})
test('raising one limit reuses the proposed plan and preserves other limits', async () => {
  const { c, jobs } = setup()
  const { id } = await c.create(owner, { ...dashboard, limits: { starts: 6, nodes: 6 } })
  const paused = await until(c, id, 'paused')
  await c.resume(owner, id, { revision: paused.revision, limits: { starts: 20 } })
  const done = await until(c, id, 'completed')
  assert.equal(done.limits.nodes, 6)
  assert.equal(jobs.filter((j) => j.task.id === 'root' && j.role === 'planner').length, 2)
})
test('reopen the shared split, re-review changed contracts, and retain an unaffected leaf', async () => {
  const { c, jobs } = setup((job) => {
    if (job.role === 'planner' && job.task.id === 'root') {
      const children = dashboardPlan()
      if (job.revision > 1) {
        children[1].outputs[0] = { ...children[1].outputs[0], schema: 'view-v2' }
        children[1].goal = 'Produce a revised display using the same flight schema'
      }
      return {
        status: 'completed',
        text: JSON.stringify({ children, coverage: 'Telemetry and display' }),
        files: {}
      }
    }
    return simulate(job)
  })
  const { id } = await c.create(owner, dashboard)
  const done = await until(c, id, 'completed')
  const display = done.nodes.find((n) => n.id === 'display')!.outputs[0]
  await c.resume(owner, id, {
    revision: done.revision,
    affected: ['analyze', 'display'],
    resolution: 'Revise the display contract'
  })
  assert.throws(() => c.download(owner, id, display.key))
  const updated = await until(c, id, 'completed')
  assert.equal(updated.nodes[0].revision, 2)
  assert.equal(updated.nodes.find((n) => n.id === 'display')!.revision, 2)
  assert.equal(jobs.filter((j) => j.task.id === 'root' && j.role === 'reviewer').length, 2)
  assert.equal(jobs.filter((j) => j.task.id === 'parse' && j.role === 'worker').length, 1)
  assert.throws(() => c.download(owner, id, display.key))
})
test('a replayed terminal snapshot is never readmitted or published twice', async () => {
  const { c, store } = setup()
  const { id } = await c.create(owner, maximum)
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
test('a new handoff across branches regrades the affected cousins but preserves the checked parser', async () => {
  const { c, jobs } = setup((job) => {
    if (job.role !== 'planner') return simulate(job)
    const root = job.task.id === 'root'
    const children = root ? dashboardPlan() : telemetryPlan()
    if (job.revision > 1) {
      const display = dashboardPlan()[1].outputs[0]
      if (root) children[1].goal = 'Publish the template for both consumers'
      children[root ? 0 : 1].inputs.push({ ...display, from: 'display' })
    }
    return { status: 'completed', text: JSON.stringify({ children, coverage: 'Revised handoff' }), files: {} }
  })
  const { id } = await c.create(owner, dashboard)
  const before = await until(c, id, 'completed')
  await c.resume(owner, id, {
    revision: before.revision,
    affected: ['display', 'analyze'],
    resolution: 'Supply the approved view to analysis too'
  })
  const after = await until(c, id, 'completed')
  const workerIds = jobs.filter((j) => j.role === 'worker').map((j) => j.task.id)
  assert.equal(workerIds.filter((id) => id === 'parse').length, 1)
  assert.equal(workerIds.filter((id) => id === 'analyze').length, 2)
  assert.equal(workerIds.filter((id) => id === 'display').length, 2)
  assert.ok(
    jobs.find((j) => j.task.id === 'analyze' && j.role === 'worker' && j.revision === 2)?.files['view.html']
  )
  assert.deepEqual(
    after.nodes.find((n) => n.id === 'parse')!.outputs,
    before.nodes.find((n) => n.id === 'parse')!.outputs
  )
})

const prompt = {
  goal: 'Explain the maximum reading on this dashboard in a short memo.',
  context: 'Traffic peaked at 8 am.',
  model: 'grok-test'
}
function completed(value: unknown, files: Job['files'] = {}): Outcome {
  return { status: 'completed', text: JSON.stringify(value), files }
}
test('a free-form prompt can split, synthesize and repair an answer before publication', async () => {
  const { c, jobs, published } = setup((job) => {
    const { role, task, revision, candidate } = job
    if (role === 'grader' && task.id === 'root')
      return completed({ decision: 'split', evidence: 'Draft the findings first.' })
    if (role === 'planner') {
      const part = { ...task.outputs[0], artifact: 'part-notes.md' }
      const children = [
        { ...task, id: 'notes', goal: 'Extract the main facts.', outputs: [part] },
        { ...task, id: 'memo', goal: 'Write a memo from the facts.', inputs: [{ ...part, from: 'notes' }] }
      ]
      return completed({ children, coverage: 'Extract facts then write.' })
    }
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
    return simulate(job)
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
    return simulate(job)
  })
  const { id } = await c.create(owner, prompt)
  const paused = await until(c, id, 'paused')
  assert.match(paused.reason!, /Who is this for/)
  await c.resume(owner, id, { revision: paused.revision, resolution: 'The morning class' })
  await until(c, id, 'completed')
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
  const { c } = setup(simulate, 100)
  const runs = await Promise.all(
    Array.from({ length: 3 }, () => c.create(owner, { ...maximum, limits: { running: 1, outstanding: 2 } }))
  )
  await sleep(10)
  assert.deepEqual(
    runs.map((r) => c.get(owner, r.id).nodes[0].status),
    ['running', 'queued', 'ready']
  )
  await Promise.all(runs.map((r) => c.cancel(owner, r.id)))
})
test('an interrupted xAI turn counts once and waits for explicit resume after a restart', async () => {
  const store = memory()
  const original = new Coordinator(new FixtureDriver(80), store)
  const { id } = await original.create(owner, prompt)
  await sleep(10)
  const saved = memory()
  await saved.save(store.records.get(id)!)
  await original.cancel(owner, id)
  const restored = new Coordinator(
    new FixtureDriver(1, (job) =>
      job.role === 'worker' ? completed({ report: 'Done' }, { 'answer.md': 'Recovered.' }) : simulate(job)
    ),
    saved
  )
  await restored.restore()
  const paused = restored.get(owner, id)
  assert.equal(paused.status, 'paused')
  assert.equal(paused.starts, 1)
  assert.equal(paused.cost, null)
  assert.match(paused.reason!, /may have been billed/)
  await restored.resume(owner, id, { revision: paused.revision, resolution: 'Retry' })
  assert.equal((await until(restored, id, 'completed')).starts, 4)
})
test('a status room can open while a run is underway', async () => {
  let finish: (value: string | null) => void = () => {}
  const voice = {
    configured: true,
    async sync() {},
    async discuss() {
      return null
    },
    report(_run: Run, onReady: (joinUrl: string) => void) {
      onReady('https://meet.livekit.io/custom?room=status')
      return new Promise<string | null>((done) => {
        finish = done
      })
    }
  }
  const { c } = setup(simulate, 2000, voice)
  const { id } = await c.create(owner, maximum)
  const opened = await c.talk(owner, id)
  assert.equal(opened.url, 'https://meet.livekit.io/custom?room=status')
  for (let i = 0; i < 40 && !c.get(owner, id).statusRoom; i++) await sleep(5)
  const live = c.get(owner, id)
  assert.equal(live.status, 'running')
  assert.equal(live.hearing, true)
  assert.equal(live.statusRoom, opened.url)
  finish('What is the status?')
  for (let i = 0; i < 40; i++) {
    if (c.get(owner, id).events.some((event) => event.message.includes('What is the status?'))) break
    await sleep(5)
  }
  const after = c.get(owner, id)
  assert.equal(after.status, 'running')
  assert.match(after.events.map((event) => event.message).join('\n'), /What is the status\?/)
  await c.cancel(owner, id)
})
test('a stalled run calls and waits for the spoken decision before continuing', async () => {
  let resolve: (value: string | null) => void = () => {}
  let started = false
  const voice = {
    configured: true,
    async sync() {},
    discuss() {
      started = true
      return new Promise<string | null>((done) => {
        resolve = done
      })
    }
  }
  const { c, jobs } = setup(
    (job) => {
      if (!job.clarifications) return { status: 'completed', text: 'no', files: {} }
      if (job.role === 'worker') return completed({ report: 'Done' }, { 'answer.md': 'A short note.' })
      return simulate(job)
    },
    1,
    voice
  )
  const { id } = await c.create(owner, { goal: 'Write a note' })
  const paused = await until(c, id, 'paused')
  for (let i = 0; i < 50 && !started; i++) await sleep(5)
  assert.equal(started, true)
  assert.match(paused.reason!, /Suggested next step/)
  assert.equal(
    jobs.some((job) => job.role === 'worker'),
    false
  )
  await c.resume(owner, id, { revision: paused.revision, resolution: 'Mention the date' })
  await sleep(20)
  assert.equal(c.get(owner, id).status, 'paused')
  assert.equal(
    jobs.some((job) => job.role === 'worker'),
    false
  )
  resolve('Keep it to one paragraph')
  await until(c, id, 'completed')
  const decided = jobs.filter((job) => job.clarifications?.some((line) => line.includes('one paragraph')))
  assert.ok(decided.length)
  assert.match(decided[0].clarifications!.join('\n'), /Mention the date/)
  assert.match(decided[0].clarifications!.join('\n'), /Suggestion that was offered/)
})
