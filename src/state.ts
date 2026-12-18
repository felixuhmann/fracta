import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Job, Role, Contract, Files, Publication, Usage } from './contracts.ts'
import { dependencies, initialTask, inputFiles, createBody } from './mission.ts'

type NodeStatus =
  | 'ready'
  | 'opening'
  | 'queued'
  | 'running'
  | 'blocked'
  | 'waiting for input'
  | 'assembling'
  | 'completed'
  | 'cancelled'
  | 'paused'
export type Node = {
  task: Contract
  candidate?: { answer: string; sessionId?: string }
  parentId?: string
  revision: number
  corrections: number
  retries: number
  status: NodeStatus
  role?: Role
  order: number
  approved?: boolean
  proposal?: Contract[]
  evidence?: string
  feedback?: string
  question?: string
  outputs: Publication[]
}
export type Attempt = {
  order: number
  job: Job
  phase: 'opening' | 'queued' | 'running' | 'uncertain' | 'finished'
  sessionId?: string
  turnId?: string
  index: number
  deadline: number
  usage?: Usage
  revoked?: boolean
  tool?: boolean
  bindings: Record<string, string>
}
export type Run = {
  id: string
  owner: string
  model?: string
  clarifications?: string[]
  revision: number
  status: 'running' | 'blocked' | 'paused' | 'completed' | 'cancelled'
  reason?: string
  limits: z.infer<typeof createBody>['limits']
  sources: Files
  nodes: Record<string, Node>
  attempts: Attempt[]
  history: {
    task: Contract
    revision: number
    outputs: Publication[]
    proposal?: Contract[]
    reason: string
  }[]
  events: { id: number; message: string; time: number }[]
  statusRoom?: string
  consultation?: {
    problem: string
    suggestion: string
    pending: boolean
    callId?: string
    joinUrl?: string
    note?: string
    affected?: string[]
  }
}
export function digest(bytes: string) {
  return createHash('sha256').update(bytes).digest('hex')
}
export function log(run: Run, message: string) {
  run.events.push({ id: ++run.revision, message, time: Date.now() })
}
export function node(task: Contract, order: number, parentId?: string): Node {
  return {
    task,
    parentId,
    order,
    status: 'ready',
    role: 'grader',
    revision: 1,
    corrections: 0,
    retries: 0,
    outputs: []
  }
}
export function newRun(owner: string, input: z.input<typeof createBody>, order: number): Run {
  const body = createBody.parse(input)
  const task = initialTask(body)
  const run: Run = {
    owner,
    model: body.model,
    id: randomUUID(),
    limits: body.limits,
    revision: 0,
    status: 'running',
    events: [],
    history: [],
    sources: inputFiles(task, body),
    nodes: { root: node(task, order) },
    attempts: []
  }
  log(run, 'Goal accepted')
  return run
}
export function counts(run: Run) {
  const starts = run.attempts.filter((a) => a.sessionId).length
  const reserved = run.attempts.filter((a) => !a.sessionId && a.phase !== 'finished').length
  const finished = run.attempts.filter((a) => a.phase === 'finished' && a.sessionId)
  const cost = finished.some((a) => a.usage?.cost == null)
    ? null
    : finished.reduce((sum, a) => sum + a.usage!.cost!, 0)
  const tokens = finished.reduce((sum, a) => sum + (a.usage?.tokens ?? 0), 0)
  return { starts, reserved, remaining: run.limits.starts - starts - reserved, tokens, cost }
}
export function snapshot(run: Run, queue: Attempt[]) {
  return {
    id: run.id,
    revision: run.revision,
    goal: run.nodes.root.task.goal,
    model: run.model,
    status: run.status,
    reason: run.reason,
    ...counts(run),
    events: run.events,
    limits: run.limits,
    ...(run.consultation?.pending ? { voice: { pending: true, url: run.consultation.joinUrl } } : {}),
    ...(run.statusRoom ? { statusRoom: run.statusRoom } : {}),
    nodes: Object.values(run.nodes).map((n) => {
      const position = queue.findIndex(
        (a) => a.job.title.startsWith(run.id + '.') && a.job.task.id === n.task.id && !a.revoked
      )
      return {
        id: n.task.id,
        parentId: n.parentId,
        goal: n.task.goal,
        status: n.status,
        role: n.role,
        revision: n.revision,
        evidence: n.evidence,
        question: n.question,
        approved: n.approved,
        dependencies: dependencies(n.task).map((i) => (i.from === 'source' ? i.artifact : i.from)),
        queuePosition: position < 0 ? undefined : position + 1,
        outputs: n.outputs.map(({ key, name, digest }) => ({ key, name, digest }))
      }
    })
  }
}
export function children(run: Run, n: Node) {
  return Object.values(run.nodes).filter((child) => child.parentId === n.task.id)
}
export function descendants(run: Run, n: Node): Node[] {
  return children(run, n).flatMap((c) => [c, ...descendants(run, c)])
}
export function lineage(run: Run, n: Node): Node[] {
  return n.parentId ? [...lineage(run, run.nodes[n.parentId]), n] : [n]
}
export function binding(run: Run, n: Node) {
  const files: Files = {},
    bindings: Record<string, string> = {},
    missing: string[] = []
  let ready = true
  for (const { from, artifact } of dependencies(n.task)) {
    const producer = run.nodes[from]
    const data =
      from === 'source' ? run.sources[artifact] : producer?.outputs.find((o) => o.name === artifact)?.content
    if (data === undefined) {
      ready = false
      if (from === 'source' || !producer) missing.push(artifact)
    } else {
      files[artifact] = data
      bindings[artifact] = digest(data)
    }
  }
  return { files, bindings, ready, missing }
}

export function firstPass(nodes: number, splits: number) {
  return 2 * nodes + splits
}
export function minimumRemaining(run: Run, parent: Node, proposed: Contract[]) {
  const old = descendants(run, parent)
  const outside = Object.values(run.nodes).filter((n) => n !== parent && !old.includes(n))
  let total = parent.role === 'reviewer' && parent.status === 'running' ? 0 : 1
  if (
    run.nodes.root.task.checks.includes('document') &&
    !outside.some((n) => n.candidate || n.outputs.some((o) => o.name === 'answer.md'))
  )
    total++
  for (const n of outside) {
    const admitted = ['opening', 'running', 'queued'].includes(n.status)
    if (n.role === 'grader') total += admitted ? 1 : 2
    if (n.role === 'worker' && !admitted) total++
    if (n.role === 'planner') total += (admitted ? 1 : 2) + 4
    if (n.role === 'reviewer')
      total += (admitted ? 0 : 1) + (n.candidate ? 0 : firstPass(n.proposal!.length, 0))
  }
  for (const task of proposed) {
    const current = old.find((n) => n.task.id === task.id)
    if (current && isDeepStrictEqual(task, current.task)) {
      if (current.status === 'completed') continue
      if (current.role === 'worker') {
        total++
        continue
      }
    }
    total += 2
  }
  return total
}
