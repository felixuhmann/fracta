import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { contract, type Contract, type Files } from './contracts.ts'
import { dependencies, initialTask, inputFiles, createBody, ranges } from './mission.ts'

const role = z.enum(['grader', 'planner', 'reviewer', 'worker'])
const text = z.string().optional()
const files = z.record(z.string(), z.string())
const proposal = z.array(contract).optional()
const publication = z.object({
  key: z.string(),
  name: z.string(),
  content: z.string(),
  mime: z.string(),
  runId: z.string(),
  nodeId: z.string(),
  revision: z.int(),
  digest: z.string(),
  sessionId: text
})
const job = z.object({
  title: z.string(),
  role,
  task: contract,
  revision: z.int(),
  candidate: z.object({ goal: z.string(), answer: z.string(), context: text }).optional(),
  children: proposal,
  evidence: text,
  feedback: text,
  files,
  missing: z.array(z.string()),
  reference: text,
  clarifications: z.array(z.string()).optional(),
  turnSeconds: z.int().optional(),
  maxBytes: z.int()
})
const taskNode = z.object({
  task: contract,
  candidate: z.object({ answer: z.string(), sessionId: text }).optional(),
  parentId: text,
  revision: z.int(),
  corrections: z.int(),
  retries: z.int(),
  status: z.enum([
    'ready',
    'opening',
    'queued',
    'running',
    'blocked',
    'waiting for input',
    'assembling',
    'completed',
    'cancelled',
    'paused'
  ]),
  role: role.optional(),
  order: z.int(),
  approved: z.boolean().optional(),
  proposal,
  evidence: text,
  feedback: text,
  question: text,
  outputs: z.array(publication)
})
const attempt = z.object({
  order: z.int(),
  job,
  phase: z.enum(['opening', 'queued', 'running', 'uncertain', 'finished']),
  sessionId: text,
  turnId: text,
  index: z.int(),
  deadline: z.number(),
  usage: z.object({ tokens: z.number(), cost: z.number().nullable() }).optional(),
  revoked: z.boolean().optional(),
  tool: z.boolean().optional(),
  bindings: files
})
const progress = z.union([
  z.object({ startId: z.int().positive(), thinking: z.literal(true) }),
  z.object({ startId: z.int().positive(), bytes: z.int().positive() })
])
const traceSchema = z.object({
  nodeId: z.string(),
  revision: z.int(),
  role: role.or(z.enum(['orchestrator', 'user'])),
  kind: z.enum(['start', 'tool', 'reply', 'notice']),
  text: z.string()
})
export const runSchema = z.object({
  id: z.uuid(),
  owner: z.string(),
  model: text,
  clarifications: z.array(z.string()).optional(),
  revision: z.int(),
  status: z.enum(['running', 'blocked', 'paused', 'completed', 'cancelled']),
  reason: text,
  limits: ranges,
  sources: files,
  nodes: z.record(z.string(), taskNode),
  attempts: z.array(attempt),
  history: z.array(
    z.object({
      task: contract,
      revision: z.int(),
      outputs: z.array(publication),
      proposal,
      reason: z.string()
    })
  ),
  events: z.array(
    z.object({
      id: z.int(),
      message: z.string(),
      time: z.number(),
      trace: traceSchema.optional(),
      progress: progress.optional()
    })
  )
})
export type Run = z.infer<typeof runSchema>
export type Node = z.infer<typeof taskNode>
export type Attempt = z.infer<typeof attempt>
export type Trace = z.infer<typeof traceSchema>
export function digest(bytes: string) {
  return createHash('sha256').update(bytes).digest('hex')
}
export function trace(
  source: Pick<Node, 'task' | 'revision'>,
  role: Trace['role'],
  kind: Trace['kind'],
  text: string
): Trace {
  return { nodeId: source.task.id, revision: source.revision, role, kind, text }
}
export function log(run: Run, message: string, detail?: Trace | z.infer<typeof progress>) {
  const event = { id: ++run.revision, message, time: Date.now() }
  const payload = detail && ('startId' in detail ? { progress: detail } : { trace: detail })
  run.events.push({ ...event, ...payload })
  return event.id
}

const credentials =
  /\b(?:xai-|sk-|gh[pousr]_|bearer\s+)|(?:api[_ -]?key|password|token|secret|session[_ -]?id)\s*["']?\s*[:=]|-----BEGIN .*PRIVATE KEY/i
const privateFields =
  /<think(?:ing)?>|"(?:job|files|candidate|reference|reasoning(?:_content)?|choices|messages|turnId|sessionId)"\s*:/i
export function isPrivate(run: Run, value: string, files: Files = {}) {
  function echoes(content?: string) {
    if (!content) return false
    const privateText = content.trim()
    return (
      value === privateText ||
      (privateText.length >= 4 && value.includes(privateText)) ||
      (value.length >= 12 && privateText.includes(value))
    )
  }
  return (
    credentials.test(value) ||
    privateFields.test(value) ||
    (run.owner.length >= 16 && value.includes(run.owner)) ||
    Object.values(run.sources).some(echoes) ||
    Object.values(files).some(echoes) ||
    run.attempts.some(
      (a) => echoes(a.job.candidate?.answer) || echoes(a.sessionId) || echoes(a.turnId) || echoes(a.job.title)
    )
  )
}
export function publicText(run: Run, value: string, files?: Files) {
  const text = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()
  if (!text || isPrivate(run, value, files) || (text !== value && isPrivate(run, text, files)))
    return '[Details withheld]'
  return text.length > 4000 ? text.slice(0, 3999) + '…' : text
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
    nodes: Object.values(run.nodes).map((n) => {
      const position = queue.findIndex(
        (a) => a.job.title.startsWith(run.id + '.') && a.job.task.id === n.task.id && !a.revoked
      )
      return {
        id: n.task.id,
        parentId: n.parentId,
        goal: n.parentId && isPrivate(run, n.task.goal) ? '[Details withheld]' : n.task.goal,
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

export function minimumRemaining(run: Run, parent: Node, proposed: Contract[]) {
  const old = descendants(run, parent)
  const outside = Object.values(run.nodes).filter((n) => n !== parent && !old.includes(n))
  let total = parent.role === 'reviewer' && parent.status === 'running' ? 0 : 1
  if (!outside.some((n) => n.candidate || n.outputs.some((o) => o.name === 'answer.md'))) total++
  for (const n of outside) {
    const admitted = ['opening', 'running', 'queued'].includes(n.status)
    if (n.role === 'grader') total += admitted ? 1 : 2
    if (n.role === 'worker' && !admitted) total++
    if (n.role === 'planner') total += (admitted ? 1 : 2) + 4
    if (n.role === 'reviewer') total += (admitted ? 0 : 1) + (n.candidate ? 0 : 2 * n.proposal!.length)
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
