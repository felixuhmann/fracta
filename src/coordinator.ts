import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { reply, type Driver, type Files, type Outcome, type Session, type TurnEvent } from './contracts.ts'
import { verify } from './delivery.ts'
import { createBody, resumeBody, limits, inputFiles, defaults } from './mission.ts'
import {
  binding,
  children,
  counts,
  descendants,
  digest,
  isPrivate,
  lineage,
  log,
  newRun,
  publicText,
  snapshot,
  trace,
  type Attempt,
  type Node,
  type Run
} from './state.ts'
import {
  approve,
  checkProposal,
  correct,
  pause,
  ready,
  reopen,
  revoke,
  schedule,
  splitReason
} from './planning.ts'

function intent(job: Attempt['job']) {
  switch (job.role) {
    case 'grader':
      return 'Checking the inputs and whether one worker can finish within the time and size limits.'
    case 'planner':
      return 'Dividing the work into tasks and assigning each file to a worker.'
    case 'worker': {
      const file = job.task.outputs[0].artifact
      if (job.feedback) return 'Revising ' + file + ' after feedback.'
      return file === 'answer.md' ? 'Writing answer.md for independent review.' : 'Writing ' + file + '.'
    }
    case 'reviewer':
      return job.candidate
        ? 'Checking the answer against the original request and available sources.'
        : 'Checking the proposed tasks for gaps, conflicting outputs and missing dependencies.'
  }
}

function admission(run: Run) {
  return { owner: run.owner, model: run.model, running: run.limits.running }
}
function regradeTimeout(n: Node, seconds: number) {
  n.role = 'grader'
  n.evidence = undefined
  n.feedback = [`The worker timed out after ${seconds}s. Reassess the work before retrying.`, n.feedback]
    .filter(Boolean)
    .join(' ')
}
function expire(run: Run, a: Attempt) {
  a.revoked = true
  const n = run.nodes[a.job.task.id]
  n.status = 'paused'
  const reason = n.task.id + ' ' + a.phase + ' timed out. Resume explicitly.'
  if (a.phase === 'running' && a.job.role === 'worker') {
    regradeTimeout(n, a.job.turnSeconds ?? run.limits.turnSeconds)
    pause(run, n, reason + ' The grader will reassess the work on resume.')
  } else pause(run, n, reason)
}
export interface Storage {
  load(): Promise<Run[]>
  save(run: Run): Promise<void>
}
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message)
  }
}

export class Coordinator {
  private runs = new Map<string, Run>()
  private sessions = new Map<Attempt, Session>()
  private timers = new Map<Attempt, NodeJS.Timeout>()
  private order = 0
  private next = () => ++this.order
  private writer = Promise.resolve()
  private observers = new Set<(run: Run) => void>()
  private stops = new Set<Attempt>()
  constructor(
    private driver: Driver,
    private store: Storage,
    private timeout?: number,
    private track: (p: Promise<void>) => void = (p) =>
      void p.catch(() => console.error('Background task failed'))
  ) {}

  private attempts() {
    return [...this.runs.values()].flatMap((run) => run.attempts.filter((a) => a.phase !== 'finished'))
  }
  private owned(owner: string, id: string) {
    const run = this.runs.get(id)
    if (!run || owner !== run.owner) throw new RequestError('Run unavailable', 404)
    return run
  }
  list(owner: string) {
    return [...this.runs.values()]
      .filter((run) => run.owner === owner)
      .map((run) => ({
        id: run.id,
        goal: run.nodes.root.task.goal,
        status: run.status,
        revision: run.revision,
        updatedAt: run.events.at(-1)!.time
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }
  get(owner: string, id: string) {
    return structuredClone(
      snapshot(
        this.owned(owner, id),
        this.attempts()
          .filter((a) => a.phase === 'queued')
          .sort((a, b) => a.order - b.order)
      )
    )
  }
  download(owner: string, id: string, key: string) {
    const run = this.owned(owner, id)
    const output = Object.values(run.nodes)
      .flatMap((n) => n.outputs)
      .find((o) => o.key === key)
    if (
      !output ||
      lineage(run, run.nodes[output.nodeId])
        .slice(0, -1)
        .some((n) => !n.approved) ||
      digest(output.content) !== output.digest
    )
      throw new RequestError('Output unavailable', 404)
    return output
  }
  subscribe(listener: (run: Run) => void) {
    this.observers.add(listener)
    return () => {
      this.observers.delete(listener)
    }
  }
  async restore() {
    for (const run of await this.store.load()) {
      if (!run.nodes.root.task.checks.includes('document')) continue
      run.limits = { ...defaults, ...run.limits }
      for (const n of Object.values(run.nodes)) {
        if (
          n.status === 'paused' &&
          n.role === 'worker' &&
          run.reason === n.task.id + ' running timed out. Resume explicitly.'
        )
          regradeTimeout(n, run.limits.turnSeconds)
      }
      this.runs.set(run.id, run)
      this.order = Math.max(
        this.order,
        ...Object.values(run.nodes).map((n) => n.order),
        ...run.attempts.map((a) => a.order ?? 0)
      )
    }
    const attached: Array<[Run, Attempt, Session]> = []
    for (const run of this.runs.values()) {
      for (const a of run.attempts.filter((a) => a.phase !== 'finished')) {
        if (run.model) {
          a.phase = 'finished'
          if (!a.revoked) {
            run.nodes[a.job.task.id].status = 'paused'
            pause(
              run,
              a.job,
              'Interrupted xAI request. Reconnect and confirm a retry in Resolution. The previous request may have been billed.'
            )
          }
          continue
        }
        const session = await this.driver.recover(a.job, a.sessionId, admission(run)).catch(() => null)
        if (!session) this.uncertain(run, a)
        else attached.push([run, a, session])
      }
      await this.store.save(run)
    }
    for (const [run, a, session] of attached) this.track(this.follow(run, a, session))
    await this.write(() => {})
  }
  async create(owner: string, body: z.input<typeof createBody>) {
    const run = newRun(owner, body, this.next())
    await this.write(() => {
      this.runs.set(run.id, run)
    })
    return this.get(owner, run.id)
  }
  async cancel(owner: string, id: string) {
    await this.write(() => {
      const run = this.owned(owner, id)
      if (run.status === 'cancelled' || run.status === 'completed') return
      run.status = 'cancelled'
      run.reason = undefined
      for (const a of run.attempts) if (a.phase !== 'finished') a.revoked = true
      for (const n of Object.values(run.nodes)) if (n.status !== 'completed') n.status = 'cancelled'
      log(run, 'Cancelled', trace(run.nodes.root, 'orchestrator', 'notice', 'Run cancelled.'))
    })
    return this.get(owner, id)
  }
  async resume(owner: string, id: string, body: z.input<typeof resumeBody>) {
    const input = resumeBody.parse(body)
    await this.write(() => {
      const run = this.owned(owner, id)
      if (input.revision !== run.revision) throw new RequestError('Stale revision')
      if (run.status === 'cancelled' || (run.status === 'completed' && !input.affected))
        throw new RequestError('Run has ended')
      if (run.attempts.some((a) => a.phase === 'uncertain'))
        throw new RequestError('Admission still uncertain. Reconcile sessions before resuming.')
      const updated = limits.parse({ ...run.limits, ...input.limits })
      const nodes = Object.values(run.nodes)
      if (
        updated.starts < counts(run).starts + counts(run).reserved ||
        updated.nodes < nodes.length ||
        nodes.some((n) => lineage(run, n).length > updated.depth + 1)
      )
        throw new RequestError('Limits cannot exclude existing work')
      if (input.affected) {
        if (
          !input.resolution ||
          input.affected.some((key) => !Object.hasOwn(run.nodes, key)) ||
          new Set(input.affected).size < 2
        )
          throw new RequestError('Name affected nodes and describe the shared change')
        if (
          !nodes.some(
            (n) => n.approved && input.affected!.every((key) => lineage(run, run.nodes[key]).includes(n))
          )
        )
          throw new RequestError('No shared approved split')
        run.limits = updated
        run.status = 'running'
        run.reason = undefined
        reopen(run, input.affected, input.resolution, this.next)
        return
      }
      const blocked = nodes.filter((n) => n.status === 'blocked')
      const message = 'Resumed with revision ' + input.revision
      if (blocked.length) {
        const files = inputFiles(run.nodes.root.task, { context: input.resolution })
        if (!blocked.some((n) => binding(run, n).missing.some((name) => files[name])))
          throw new RequestError('Supply the missing source')
        Object.assign(run.sources, files)
        for (const n of blocked)
          if (!binding(run, n).missing.length) {
            log(run, message, trace(n, 'user', 'reply', 'Provided the missing input.'))
            n.revision++
            schedule(n, 'grader', this.next())
          }
      } else if (run.status !== 'paused' || (!input.resolution && isDeepStrictEqual(updated, run.limits))) {
        throw new RequestError('Provide an explicit resolution or change a limit')
      } else {
        const target = nodes.find((n) => n.status === 'paused') ?? run.nodes.root
        const text = input.resolution ? publicText(run, input.resolution) : 'Updated the run limits.'
        log(run, message, trace(target, 'user', 'reply', text))
        if (input.resolution) (run.clarifications ??= []).push(input.resolution)
      }
      run.limits = updated
      run.status = 'running'
      run.reason = undefined
      for (const n of nodes.filter((n) => n.status === 'paused')) {
        n.retries = 0
        if (n.role !== 'reviewer') n.revision++
        schedule(n, n.role!, this.next())
      }
    })
    return this.get(owner, id)
  }

  private write(change: () => void | Promise<void>) {
    const task = this.writer.then(async () => {
      const before = new Map([...this.runs.values()].map((r) => [r, r.revision]))
      await change()
      const launches = this.dispatch()
      for (const run of this.runs.values())
        if (before.get(run) !== run.revision) {
          await this.store.save(run)
          for (const observe of this.observers) observe(run)
        }
      for (const [a, s] of this.sessions)
        if (a.revoked && !this.stops.has(a)) {
          this.stops.add(a)
          void s.stop().catch(() => {
            this.stops.delete(a)
          })
        }
      for (const [run, a] of launches) this.track(this.start(run, a))
    })
    this.writer = task.catch((error) => {
      if (!(error instanceof RequestError)) console.error('Coordinator write failed', error.name)
    })
    return task
  }

  private dispatch() {
    const launches: Array<[Run, Attempt]> = []
    const eligible = [...this.runs.values()]
      .filter((r) => r.status === 'running')
      .flatMap((run) =>
        Object.values(run.nodes)
          .filter((n) => ready(run, n))
          .map((n) => ({ run, n }))
      )
      .sort((a, b) => a.n.order - b.n.order)
    for (const { run, n } of eligible) {
      if (this.attempts().length >= run.limits.outstanding) continue
      if (!run.model && run.limits.running === 1 && run.attempts.some((a) => a.phase !== 'finished')) continue
      if (run.status !== 'running') continue
      if (n.role === 'reviewer' && !n.candidate) {
        try {
          const problem = checkProposal(run, n)
          if (problem) {
            n.status = 'paused'
            pause(run, n, problem)
            continue
          }
        } catch (error) {
          n.status = 'paused'
          n.role = 'planner'
          pause(run, n, publicText(run, (error as Error).message))
          continue
        }
      }
      const { remaining, cost } = counts(run)
      if (remaining <= 0) {
        pause(run, n, 'No session starts remaining')
        continue
      }
      if (run.limits.spending != null && (cost == null || cost >= run.limits.spending)) {
        pause(run, n, cost == null ? 'Cost estimate unavailable' : 'Spending threshold reached')
        continue
      }
      const { files, bindings, missing } = binding(run, n)
      const role = n.role!
      const title = [run.id, n.task.id, n.revision, role, run.attempts.length + 1].join('.')
      const a: Attempt = {
        order: this.next(),
        phase: 'opening',
        deadline: Date.now() + (this.timeout ?? run.limits.queueSeconds * 1000),
        index: -1,
        bindings,
        job: {
          title,
          role,
          turnSeconds: run.limits.turnSeconds,
          reference: role !== 'worker' && !n.candidate ? files['context.txt'] : undefined,
          clarifications: run.clarifications?.slice(),
          candidate: n.candidate
            ? {
                goal: run.nodes.root.task.goal,
                answer: n.candidate.answer,
                context: run.sources['context.txt']
              }
            : undefined,
          task: n.task,
          revision: n.revision,
          missing,
          files: role === 'worker' ? files : {},
          feedback: n.feedback,
          evidence: n.evidence,
          maxBytes: run.limits.maxBytes,
          children: role === 'reviewer' || role === 'planner' ? n.proposal : undefined
        }
      }
      run.attempts.push(a)
      n.status = 'opening'
      log(run, n.task.id + ' · ' + role + ' ready')
      launches.push([run, a])
    }
    for (const run of this.runs.values()) {
      if (
        run.status === 'running' &&
        Object.values(run.nodes).some((n) => n.status === 'blocked') &&
        !run.attempts.some((a) => a.phase !== 'finished') &&
        !eligible.some((e) => e.run === run)
      ) {
        run.status = 'blocked'
        log(run, 'Waiting for a source')
      }
    }
    return launches
  }

  private arm(run: Run, a: Attempt) {
    clearTimeout(this.timers.get(a))
    const timer = setTimeout(
      () =>
        void this.write(() => {
          if (a.phase === 'finished' || a.revoked) return
          if (a.deadline > Date.now()) {
            this.arm(run, a)
            return
          }
          expire(run, a)
        }),
      Math.max(0, a.deadline - Date.now())
    )
    this.timers.set(a, timer.unref())
  }
  private uncertain(run: Run, a: Attempt) {
    a.phase = 'uncertain'
    clearTimeout(this.timers.get(a))
    pause(run, a.job, 'Uncertain admission for ' + a.job.task.id + '. Reservation held.')
  }
  private async start(run: Run, a: Attempt) {
    this.arm(run, a)
    const session = await this.driver
      .open(a.job, admission(run))
      .catch(() => this.driver.recover(a.job, undefined, admission(run)).catch(() => null))
    if (session) await this.follow(run, a, session)
    else await this.write(() => this.uncertain(run, a))
  }
  private async follow(run: Run, a: Attempt, session: Session) {
    this.sessions.set(a, session)
    await this.write(() => {
      a.sessionId = session.id
      if (!a.revoked && a.deadline <= Date.now()) expire(run, a)
      if (a.phase === 'opening' || a.phase === 'uncertain') a.phase = 'queued'
      if (!a.revoked) run.nodes[a.job.task.id].status = a.phase === 'running' ? 'running' : 'queued'
      log(run, a.job.task.id + ' · ' + a.job.role + ' admitted')
      this.arm(run, a)
    })
    let startId: number | undefined
    let received = 0
    const emit = (e: TurnEvent) =>
      this.write(() => {
        if (e.index <= a.index || a.phase === 'finished') return
        a.index = e.index
        a.turnId = e.turnId ?? a.turnId
        if (a.revoked) return
        if (e.type === 'thinking') {
          if (startId && !received)
            log(run, a.job.task.id + ' · ' + a.job.role + ' thinking', { startId, thinking: true })
        } else if (e.type === 'progress') {
          if (!startId || !Number.isSafeInteger(e.bytes) || e.bytes <= received) return
          received = e.bytes
          log(run, a.job.task.id + ' · ' + a.job.role + ' responding', { startId, bytes: received })
        } else if (e.type === 'tool') {
          a.tool = true
          const activity = e.actions?.length
            ? 'Asked to ' + new Intl.ListFormat('en').format(e.actions) + '.'
            : 'Requested a tool.'
          log(run, a.job.task.id + ' · tool activity', trace(a.job, a.job.role, 'tool', activity))
        } else {
          const started = e.type === 'started' && a.phase !== 'running'
          if (started) {
            a.phase = 'running'
            a.deadline = Date.now() + (this.timeout ?? run.limits.turnSeconds * 1000)
            this.arm(run, a)
          }
          run.nodes[a.job.task.id].status = a.phase === 'running' ? 'running' : 'queued'
          const message = a.job.task.id + ' · ' + a.job.role + ' ' + a.phase
          if (started) startId = log(run, message, trace(a.job, a.job.role, 'start', intent(a.job)))
          else log(run, message)
        }
      })
    let outcome: Outcome
    try {
      outcome = await session.wait(a.index + 1, emit)
    } catch {
      try {
        const restored = await this.driver.recover(a.job, session.id, admission(run))
        if (!restored) throw Error()
        outcome = await restored.wait(a.index + 1, emit)
      } catch {
        await this.write(() => this.uncertain(run, a))
        return
      }
    }
    await this.write(async () => {
      if (a.phase === 'finished') return
      clearTimeout(this.timers.get(a))
      this.timers.delete(a)
      this.sessions.delete(a)
      this.stops.delete(a)
      a.phase = 'finished'
      a.usage = outcome.usage
      log(run, a.job.task.id + ' · ' + a.job.role + (a.revoked ? ' superseded' : ' ' + outcome.status))
      if (a.revoked) return
      const n = run.nodes[a.job.task.id]
      if (outcome.status === 'cancelled') {
        n.status = 'paused'
        pause(run, n, n.task.id + ' interrupted')
        return
      }
      try {
        if (outcome.status === 'failed' || (a.tool && n.role !== 'worker'))
          throw Error('Turn failed or used disallowed tools')
        await this.apply(run, n, a, outcome)
      } catch (error) {
        n.feedback = (error as Error).message
        const reason = publicText(run, n.feedback)
        if (n.retries++ < run.limits.retries) {
          log(
            run,
            n.task.id + ' retry. ' + reason,
            trace(n, 'orchestrator', 'notice', 'Retrying the ' + a.job.role + '. ' + reason)
          )
          schedule(n, a.job.role, this.next())
        } else {
          n.status = 'paused'
          pause(run, n, n.task.id + ' repeated failure. ' + reason)
        }
      }
    })
  }

  private async apply(run: Run, n: Node, a: Attempt, outcome: Outcome) {
    const { role } = a.job
    switch (role) {
      case 'grader': {
        const grade = reply(role, outcome.text)
        n.evidence = publicText(run, grade.evidence)
        n.retries = 0
        const { missing } = binding(run, n)
        const question = grade.decision === 'blocked' ? publicText(run, grade.question) : ''
        const decision = { ready: 'Ready for one worker.', split: 'Split the task.', blocked: 'Blocked.' }
        const summary = decision[grade.decision] + ' ' + n.evidence
        log(
          run,
          n.task.id + ' · ' + summary,
          trace(n, role, 'reply', question ? summary + ' ' + question : summary)
        )
        if (missing.length) {
          n.status = 'blocked'
          n.question = question || 'Supply ' + missing.join(', ')
          if (!question) log(run, n.question, trace(n, 'orchestrator', 'notice', n.question))
          return
        }
        if (grade.decision === 'blocked') {
          n.status = 'paused'
          pause(run, n, question, 'Paused for clarification.')
          return
        }
        const override = splitReason(grade, run.limits)
        if (override) {
          n.evidence = publicText(run, override)
          const notice = 'Splitting the task. ' + n.evidence
          log(run, n.task.id + ' · ' + notice, trace(n, 'orchestrator', 'notice', notice))
        }
        const split = grade.decision === 'split' || !!override
        if (split && lineage(run, n).length > run.limits.depth) {
          n.status = 'paused'
          pause(run, n, n.task.id + ' needs a split at the depth limit')
          return
        }
        if (!split) {
          for (const old of descendants(run, n)) {
            revoke(run, old, 'Branch now fits one session')
            delete run.nodes[old.task.id]
          }
          n.proposal = undefined
        }
        schedule(n, split ? 'planner' : 'worker', this.next())
        return
      }
      case 'planner': {
        const plan = reply(role, outcome.text)
        for (const child of plan.children) {
          const names = [child.id, ...child.outputs.map((o) => o.artifact)]
          if (names.some((name) => isPrivate(run, name)))
            throw Error('Use public task IDs and artifact names')
        }
        const ids = plan.children.map((child) => child.id).join(', ')
        const coverage = publicText(run, plan.coverage)
        log(run, n.task.id + ' proposed ' + ids, trace(n, role, 'reply', 'Proposed ' + ids + '. ' + coverage))
        n.proposal = plan.children
        n.retries = 0
        try {
          const limit = checkProposal(run, n)
          if (limit) {
            n.status = 'paused'
            n.role = 'reviewer'
            n.feedback = plan.coverage
            pause(run, n, limit)
            return
          }
        } catch (error) {
          correct(run, n, 'planner', (error as Error).message, this.next())
          return
        }
        n.feedback = plan.coverage
        schedule(n, 'reviewer', this.next())
        return
      }
      case 'reviewer': {
        const review = reply(role, outcome.text)
        const decision = review.approved ? 'Approved' : 'Rejected'
        const evidence = publicText(run, review.evidence)
        const summary = decision + (n.candidate ? ' the answer. ' : ' the split. ') + evidence
        log(run, n.task.id + ' review. ' + summary, trace(n, role, 'reply', summary))
        if (n.candidate) {
          const candidate = n.candidate
          if (!review.approved) {
            n.candidate = undefined
            correct(run, n, 'worker', review.evidence, this.next(), true)
          } else {
            await this.publish(run, n, { 'answer.md': candidate.answer }, candidate.sessionId)
            n.candidate = undefined
          }
          return
        }
        if (!review.approved) correct(run, n, 'planner', review.evidence, this.next(), true)
        else {
          try {
            const problem = checkProposal(run, n)
            if (problem) {
              n.status = 'paused'
              pause(run, n, problem)
              return
            }
          } catch (error) {
            correct(run, n, 'planner', (error as Error).message, this.next())
            return
          }
          approve(run, n, this.next)
          await this.assembleReady(run, n)
        }
        return
      }
      case 'worker': {
        const { report } = reply(role, outcome.text)
        const current = binding(run, n)
        if (!current.ready || !isDeepStrictEqual(a.bindings, current.bindings)) {
          schedule(n, 'grader', this.next())
          return
        }
        try {
          if (Object.values(outcome.files).reduce((sum, s) => sum + Buffer.byteLength(s), 0) > a.job.maxBytes)
            throw Error('Worker exceeded byte limit')
          verify(n.task, outcome.files)
        } catch (error) {
          correct(run, n, 'worker', (error as Error).message, this.next())
          return
        }
        const text = publicText(run, report, { ...a.job.files, ...outcome.files })
        log(run, n.task.id + ' · worker report', trace(n, role, 'reply', text))
        if (n.task.outputs.some((o) => o.artifact === 'answer.md')) {
          n.candidate = { answer: outcome.files['answer.md'], sessionId: a.sessionId }
          n.retries = 0
          schedule(n, 'reviewer', this.next())
          return
        }
        await this.publish(run, n, outcome.files, a.sessionId)
      }
    }
  }

  private async publish(run: Run, n: Node, files: Files, sessionId?: string) {
    const outputs = n.task.outputs.map(({ artifact: name }) => {
      const content = files[name]!
      const hash = digest(content)
      return {
        key: [run.id, n.task.id, n.revision, name, hash].join('.'),
        content,
        mime: 'text/markdown',
        name,
        digest: hash,
        nodeId: n.task.id,
        runId: run.id,
        revision: n.revision,
        sessionId
      }
    })
    try {
      for (const output of outputs) await this.driver.publish(output)
    } catch {
      throw Error('Artifact publication failed')
    }
    n.outputs = outputs
    n.status = 'completed'
    n.role = undefined
    const names = outputs.map((o) => o.name).join(', ')
    log(run, n.task.id + ' verified ' + names, trace(n, 'orchestrator', 'notice', 'Verified ' + names))
    if (!n.parentId) {
      run.status = 'completed'
      run.reason = undefined
      return
    }
    await this.assembleReady(run, run.nodes[n.parentId])
  }

  private async assembleReady(run: Run, parent: Node) {
    const parts = children(run, parent)
    if (
      !parent.approved ||
      parent.status !== 'assembling' ||
      !parts.length ||
      parts.some((c) => c.status !== 'completed')
    )
      return
    const name = parent.task.outputs[0].artifact
    const output = parts.flatMap((child) => child.outputs).find((file) => file.name === name)
    const assembled = output ? { [name]: output.content } : {}
    try {
      verify(parent.task, assembled)
      await this.publish(run, parent, assembled)
    } catch (error) {
      parent.approved = false
      correct(run, parent, 'planner', (error as Error).message, this.next())
    }
  }
}
