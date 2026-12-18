import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { reply, type Driver, type Files, type Outcome, type Session, type TurnEvent } from './contracts.ts'
import { assemble, verify, view } from './delivery.ts'
import { createBody, resumeBody, limits, inputFiles, defaults } from './mission.ts'
import {
  binding,
  children,
  counts,
  descendants,
  digest,
  lineage,
  log,
  newRun,
  snapshot,
  type Attempt,
  type Node,
  type Run
} from './state.ts'
import { approve, checkProposal, correct, pause, ready, reopen, revoke, schedule } from './planning.ts'
import { suggest, type Voice } from './mazed.ts'

function admission(run: Run) {
  return { owner: run.owner, model: run.model, running: run.limits.running }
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
      void p.catch(() => console.error('Background task failed')),
    private voice?: Voice
  ) {}
  private dialing = new Set<string>()
  private statusWait = new Map<string, Promise<string>>()

  private attempts() {
    return [...this.runs.values()].flatMap((run) => run.attempts.filter((a) => a.phase !== 'finished'))
  }
  private owned(owner: string, id: string) {
    const run = this.runs.get(id)
    if (!run || owner !== run.owner) throw new RequestError('Run unavailable', 404)
    return run
  }
  get(owner: string, id: string) {
    const body: ReturnType<typeof snapshot> & { hearing?: boolean } = snapshot(
      this.owned(owner, id),
      this.attempts()
        .filter((a) => a.phase === 'queued')
        .sort((a, b) => a.order - b.order)
    )
    if (this.voice?.configured) body.hearing = true
    return structuredClone(body)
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
      run.limits = { ...defaults, ...run.limits }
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
      log(run, 'Cancelled')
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
        if (run.consultation?.pending) {
          this.hold(run, input.resolution, input.affected, updated)
          return
        }
        this.clearCall(run)
        run.limits = updated
        run.status = 'running'
        run.reason = undefined
        reopen(run, input.affected, input.resolution, this.next)
        return
      }
      if (run.consultation?.pending) {
        this.hold(run, input.resolution, undefined, updated)
        const blockedNow = nodes.filter((n) => n.status === 'blocked')
        if (blockedNow.length) {
          const files = inputFiles(run.nodes.root.task, input)
          if (blockedNow.some((n) => binding(run, n).missing.some((name) => files[name as keyof Files])))
            Object.assign(run.sources, files)
        }
        return
      }
      this.clearCall(run)
      const blocked = nodes.filter((n) => n.status === 'blocked')
      if (blocked.length) {
        const files = inputFiles(run.nodes.root.task, input)
        if (!blocked.some((n) => binding(run, n).missing.some((name) => files[name as keyof Files])))
          throw new RequestError('Supply the missing source')
        Object.assign(run.sources, files)
        for (const n of blocked)
          if (!binding(run, n).missing.length) {
            n.revision++
            schedule(n, 'grader', this.next())
          }
      } else if (run.status !== 'paused' || (!input.resolution && isDeepStrictEqual(updated, run.limits))) {
        throw new RequestError('Provide an explicit resolution or change a limit')
      }
      run.limits = updated
      run.status = 'running'
      run.reason = undefined
      if (input.resolution && run.nodes.root.task.checks.includes('document'))
        (run.clarifications ??= []).push(input.resolution)
      for (const n of nodes.filter((n) => n.status === 'paused')) {
        n.retries = 0
        if (n.role !== 'reviewer') n.revision++
        if (!run.clarifications) n.feedback = [n.feedback, input.resolution].filter(Boolean).join(' ')
        schedule(n, n.role!, this.next())
      }
      log(run, 'Resumed with revision ' + input.revision)
    })
    return this.get(owner, id)
  }

  private hold(
    run: Run,
    resolution: string | undefined,
    affected: string[] | undefined,
    updated: Run['limits']
  ) {
    const call = run.consultation!
    if (resolution) call.note = [call.note, resolution].filter(Boolean).join('\n')
    if (affected) call.affected = affected
    run.limits = updated
    log(run, 'Saved your note. The solution waits for what you say on the call.')
  }
  private clearCall(run: Run) {
    run.consultation = undefined
    this.dialing.delete(run.id)
  }
  private escalate() {
    const calls: Run[] = []
    if (!this.voice?.configured) return calls
    for (const run of this.runs.values()) {
      if (run.status !== 'paused' && run.status !== 'blocked') continue
      const problem =
        run.consultation?.problem && run.reason?.includes(run.consultation.problem)
          ? run.consultation.problem
          : run.reason || Object.values(run.nodes).find((n) => n.question)?.question || 'The run is waiting.'
      if (run.consultation?.pending) {
        if (!this.dialing.has(run.id)) {
          this.dialing.add(run.id)
          calls.push(run)
        }
        continue
      }
      if (run.consultation?.problem === problem) continue
      const suggestion = suggest(problem)
      run.consultation = { problem, suggestion, pending: true }
      const waiting = Object.values(run.nodes).find((n) => n.status === 'blocked' && n.question)
      if (waiting?.question && !waiting.question.includes('Suggested next step:'))
        waiting.question += ' Suggested next step: ' + suggestion
      run.reason = problem + ' Suggested next step: ' + suggestion
      log(run, 'Calling you. ' + run.reason)
      this.dialing.add(run.id)
      calls.push(run)
    }
    return calls
  }
  private async dial(run: Run) {
    try {
      const spoken = await this.voice!.discuss(run, (callId, joinUrl) => {
        void this.write(() => {
          const current = this.runs.get(run.id)
          if (!current?.consultation) return
          current.consultation.callId = callId
          if (!joinUrl || current.consultation.joinUrl === joinUrl) return
          current.consultation.joinUrl = joinUrl
          log(current, 'Join the room: ' + joinUrl)
        })
      })
      await this.write(() => this.finishCall(run.id, spoken))
    } catch (error) {
      await this.write(() => {
        const current = this.runs.get(run.id)
        if (!current?.consultation?.pending) return
        current.consultation.pending = false
        this.dialing.delete(current.id)
        log(
          current,
          'Could not place the call. ' +
            (error instanceof Error ? error.message : 'Unknown') +
            ' Answer in Resolution to continue.'
        )
      })
    }
  }
  private finishCall(id: string, spoken: string | null) {
    const run = this.runs.get(id)
    if (!run?.consultation?.pending) return
    if (!spoken) {
      run.consultation.pending = false
      this.dialing.delete(run.id)
      log(run, 'The call ended without a decision. Answer in Resolution before work continues.')
      return
    }
    const resolution = [
      'Decision from the call: ' + spoken,
      run.consultation.note ? 'Also noted: ' + run.consultation.note : '',
      'Suggestion that was offered: ' + run.consultation.suggestion
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 16000)
    this.release(run, resolution, run.consultation.affected)
  }
  private release(run: Run, resolution: string, affected?: string[]) {
    const nodes = Object.values(run.nodes)
    if (affected?.length) {
      this.clearCall(run)
      run.status = 'running'
      run.reason = undefined
      reopen(run, affected, resolution, this.next)
      log(run, 'Applying the decision from the call')
      return
    }
    const blocked = nodes.filter((n) => n.status === 'blocked')
    if (blocked.length && blocked.every((n) => binding(run, n).missing.length)) {
      run.consultation!.pending = false
      this.dialing.delete(run.id)
      ;(run.clarifications ??= []).push(resolution)
      log(run, 'Recorded the call. The missing source is still required.')
      return
    }
    this.clearCall(run)
    if (run.nodes.root.task.checks.includes('document')) (run.clarifications ??= []).push(resolution)
    for (const n of blocked)
      if (!binding(run, n).missing.length) {
        n.revision++
        schedule(n, 'grader', this.next())
      }
    run.status = 'running'
    run.reason = undefined
    for (const n of nodes.filter((n) => n.status === 'paused')) {
      n.retries = 0
      if (n.role !== 'reviewer') n.revision++
      if (!run.clarifications) n.feedback = [n.feedback, resolution].filter(Boolean).join(' ')
      schedule(n, n.role!, this.next())
    }
    log(run, 'Applying the decision from the call')
  }
  async talk(owner: string, id: string) {
    const run = this.owned(owner, id)
    if (!this.voice?.configured || !this.voice.report) throw new RequestError('Voice is not configured')
    if (run.consultation?.pending) {
      if (!run.consultation.joinUrl) throw new RequestError('The voice room is still opening', 409)
      return { url: run.consultation.joinUrl }
    }
    if (run.status !== 'running') throw new RequestError('This run is finished')
    if (run.statusRoom) return { url: run.statusRoom }
    let pending = this.statusWait.get(run.id)
    if (!pending) {
      pending = new Promise<string>((resolve, reject) => {
        let opened = false
        this.track(
          this.voice!.report!(run, (url) => {
            opened = true
            resolve(url)
            void this.write(() => {
              const current = this.runs.get(run.id)
              if (!current || current.status !== 'running') return
              current.statusRoom = url
              log(current, 'Status room: ' + url)
            })
          })
            .then((spoken) =>
              this.write(() => {
                this.statusWait.delete(run.id)
                const current = this.runs.get(run.id)
                if (!current) return
                current.statusRoom = undefined
                if (spoken) log(current, 'You said: ' + spoken)
              })
            )
            .catch((error: unknown) => {
              this.statusWait.delete(run.id)
              const message = error instanceof Error ? error.message : 'Voice failed'
              if (!opened) reject(new RequestError(message))
              else console.error('Status call failed', message)
            })
        )
      })
      this.statusWait.set(run.id, pending)
    }
    return { url: await pending }
  }
  private syncStatus() {
    if (!this.voice?.configured) return
    const live = [...this.runs.values()]
      .filter((run) => run.status === 'running' && !run.consultation)
      .sort((a, b) => b.revision - a.revision)[0]
    if (live) void this.voice.sync(live)
  }

  private write(change: () => void | Promise<void>) {
    const task = this.writer.then(async () => {
      const before = new Map([...this.runs.values()].map((r) => [r, r.revision]))
      await change()
      const launches = this.dispatch()
      const calls = this.escalate()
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
      for (const run of calls) this.track(this.dial(run))
      this.syncStatus()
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
            pause(run, problem)
            continue
          }
        } catch (error) {
          n.status = 'paused'
          n.role = 'planner'
          pause(run, (error as Error).message)
          continue
        }
      }
      const { remaining, cost } = counts(run)
      if (remaining <= 0) {
        pause(run, 'No session starts remaining')
        continue
      }
      if (run.limits.spending != null && (cost == null || cost >= run.limits.spending)) {
        pause(run, cost == null ? 'Cost estimate unavailable' : 'Spending threshold reached')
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
          a.revoked = true
          const n = run.nodes[a.job.task.id]
          n.status = 'paused'
          pause(run, n.task.id + ' ' + a.phase + ' timed out. Resume explicitly.')
        }),
      Math.max(0, a.deadline - Date.now())
    )
    this.timers.set(a, timer.unref())
  }
  private uncertain(run: Run, a: Attempt) {
    a.phase = 'uncertain'
    clearTimeout(this.timers.get(a))
    pause(run, 'Uncertain admission for ' + a.job.task.id + '. Reservation held.')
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
      if (!a.revoked && a.deadline <= Date.now()) {
        a.revoked = true
        run.nodes[a.job.task.id].status = 'paused'
        pause(run, a.job.task.id + ' ' + a.phase + ' timed out. Resume explicitly.')
      }
      if (a.phase === 'opening' || a.phase === 'uncertain') a.phase = 'queued'
      if (!a.revoked) run.nodes[a.job.task.id].status = a.phase === 'running' ? 'running' : 'queued'
      log(run, a.job.task.id + ' · ' + a.job.role + ' admitted')
      this.arm(run, a)
    })
    const emit = (e: TurnEvent) =>
      this.write(() => {
        if (e.index <= a.index || a.phase === 'finished') return
        a.index = e.index
        a.turnId = e.turnId ?? a.turnId
        if (e.type === 'tool') {
          a.tool = true
          log(run, a.job.task.id + ' · tool activity')
        } else if (!a.revoked) {
          if (e.type === 'started') {
            a.phase = 'running'
            a.deadline = Date.now() + (this.timeout ?? run.limits.turnSeconds * 1000)
            this.arm(run, a)
          }
          run.nodes[a.job.task.id].status = a.phase === 'running' ? 'running' : 'queued'
          log(run, a.job.task.id + ' · ' + a.job.role + ' ' + a.phase)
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
        pause(run, n.task.id + ' interrupted')
        return
      }
      try {
        if (outcome.status === 'failed' || (a.tool && n.role !== 'worker'))
          throw Error('Turn failed or used disallowed tools')
        await this.apply(run, n, a, outcome)
      } catch (error) {
        n.feedback = (error as Error).message
        if (n.retries++ < run.limits.retries) {
          log(run, n.task.id + ' retry. ' + n.feedback)
          schedule(n, a.job.role, this.next())
        } else {
          n.status = 'paused'
          pause(run, n.task.id + ' repeated failure. ' + n.feedback)
        }
      }
    })
  }

  private async apply(run: Run, n: Node, a: Attempt, outcome: Outcome) {
    const { role } = a.job
    switch (role) {
      case 'grader': {
        const grade = reply(role, outcome.text)
        n.evidence = grade.evidence
        n.retries = 0
        log(run, n.task.id + ' · ' + grade.decision + '. ' + grade.evidence)
        const { missing } = binding(run, n)
        if (missing.length) {
          n.status = 'blocked'
          n.question = grade.decision === 'blocked' ? grade.question : 'Supply ' + missing.join(', ')
          return
        }
        if (grade.decision === 'blocked') {
          n.status = 'paused'
          pause(run, grade.question)
          return
        }
        const split = grade.decision === 'split' || grade.estimatedBytes > run.limits.maxBytes
        if (split && lineage(run, n).length > run.limits.depth) {
          n.status = 'paused'
          pause(run, n.task.id + ' needs a split at the depth limit')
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
        n.proposal = plan.children
        n.retries = 0
        try {
          const limit = checkProposal(run, n)
          if (limit) {
            n.status = 'paused'
            n.role = 'reviewer'
            n.feedback = plan.coverage
            pause(run, limit)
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
        if (n.candidate) {
          const candidate = n.candidate
          if (!review.approved) {
            n.candidate = undefined
            correct(run, n, 'worker', review.evidence, this.next())
          } else {
            log(run, 'Answer review passed. ' + review.evidence)
            await this.publish(run, n, { 'answer.md': candidate.answer }, candidate.sessionId)
            n.candidate = undefined
          }
          return
        }
        if (!review.approved) correct(run, n, 'planner', review.evidence, this.next())
        else {
          try {
            const problem = checkProposal(run, n)
            if (problem) {
              n.status = 'paused'
              pause(run, problem)
              return
            }
          } catch (error) {
            correct(run, n, 'planner', (error as Error).message, this.next())
            return
          }
          log(run, n.task.id + ' review. ' + review.evidence)
          approve(run, n, this.next)
          await this.assembleReady(run, n)
        }
        return
      }
      case 'worker': {
        reply(role, outcome.text)
        const current = binding(run, n)
        if (!current.ready || !isDeepStrictEqual(a.bindings, current.bindings)) {
          schedule(n, 'grader', this.next())
          return
        }
        try {
          const html = outcome.files['index.html']
          if (Object.values(outcome.files).reduce((sum, s) => sum + Buffer.byteLength(s), 0) > a.job.maxBytes)
            throw Error('Worker exceeded byte limit')
          if (html?.startsWith(view)) outcome.files['index.html'] = assemble(view, html.slice(view.length))
          verify(n.task, outcome.files, run.sources)
        } catch (error) {
          correct(run, n, 'worker', (error as Error).message, this.next())
          return
        }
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
      const mime = name.endsWith('.md')
        ? 'text/markdown'
        : name.endsWith('.html')
          ? 'text/html'
          : 'application/json'
      return {
        key: [run.id, n.task.id, n.revision, name, hash].join('.'),
        content,
        mime,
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
    log(run, n.task.id + ' verified ' + outputs.map((o) => o.name).join(', '))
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
    const assembled: Files = {}
    for (const child of parts)
      for (const output of child.outputs) assembled[output.name as keyof Files] = output.content
    try {
      if (parent.task.checks.includes('dashboard'))
        assembled['index.html'] = assemble(assembled['view.html']!, assembled['flight.json']!)
      verify(parent.task, assembled, run.sources)
      await this.publish(run, parent, assembled)
    } catch (error) {
      parent.approved = false
      correct(run, parent, 'planner', (error as Error).message, this.next())
    }
  }
}
