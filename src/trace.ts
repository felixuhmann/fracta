import { z } from 'zod'
import { contract, role, runStatus, nodeStatus, eventSchema } from './contracts.ts'
import { ranges } from './mission.ts'
import type { snapshot } from './state.ts'

type Snapshot = ReturnType<typeof snapshot>
export type Frame = { time: number; snapshot: Omit<Snapshot, 'events'> }
export type Recording = { current: Snapshot; frames: Frame[] }
export const maxTraceBytes = 16 * 1024 * 1024

const id = contract.shape.id
const count = z.int().nonnegative()
const revision = count.positive()
const time = count.max(8640000000000000)
const text = z.string().max(64000)
const node = z
  .object({
    id,
    parentId: id.optional(),
    goal: text.min(1),
    status: nodeStatus,
    role: role.optional(),
    revision,
    evidence: text.optional(),
    question: text.optional(),
    approved: z.boolean().optional(),
    dependencies: z.array(text).max(32),
    queuePosition: revision.optional(),
    outputs: z.array(z.object({ key: text, name: text, digest: text })).max(8)
  })
  .transform((task) => ({
    parentId: undefined,
    role: undefined,
    evidence: undefined,
    question: undefined,
    approved: undefined,
    queuePosition: undefined,
    ...task
  }))
const archive = z.object({
  format: z.literal('fracta-trace'),
  version: z.literal(1),
  id: z.uuid(),
  goal: text.min(1),
  model: text.optional(),
  events: z
    .array(eventSchema.extend({ id: revision, time }))
    .min(1)
    .max(20000),
  nodes: z.array(node).max(20000),
  frames: z
    .array(
      z.object({
        revision,
        status: runStatus,
        reason: text.optional(),
        starts: count,
        reserved: count,
        remaining: z.int(),
        tokens: count,
        cost: z.number().nonnegative().nullable(),
        limits: ranges,
        nodes: z.array(count).min(1).max(512)
      })
    )
    .min(1)
    .max(5000)
})

export function encodeTrace({ current, frames }: Recording) {
  const { id, goal, model, events } = current
  const indices = new Map<string, number>()
  const nodes: Snapshot['nodes'] = []
  const steps = frames.map(({ snapshot }) => {
    const { revision, status, reason, starts, reserved, remaining, tokens, cost, limits } = snapshot
    return {
      revision,
      status,
      reason,
      starts,
      reserved,
      remaining,
      tokens,
      cost,
      limits,
      nodes: snapshot.nodes.map((task) => {
        const key = JSON.stringify(task)
        if (!indices.has(key)) indices.set(key, nodes.push(task) - 1)
        return indices.get(key)!
      })
    }
  })
  return JSON.stringify(
    archive.parse({ format: 'fracta-trace', version: 1, id, goal, model, events, nodes, frames: steps })
  )
}

export function decodeTrace(json: string): Recording {
  if (new TextEncoder().encode(json).length > maxTraceBytes) throw Error('Trace too large')
  const { id, goal, model, events, nodes, frames: steps } = archive.parse(JSON.parse(json))
  if (events.some((e, i) => e.id !== i + 1) || steps.at(-1)!.revision !== events.length)
    throw Error('Incomplete recording')
  const frames = steps.map(({ nodes: indices, ...step }, i) => {
    if (step.revision <= (steps[i - 1]?.revision ?? 0)) throw Error('Invalid frame order')
    const tasks = indices.map((index) => nodes[index])
    const tree = new Map(tasks.map((task) => [task.id, task.parentId]))
    if (tree.size !== tasks.length || !tree.has('root') || tree.get('root')) throw Error('Invalid task tree')
    for (const task of tasks) {
      let parent = task.id
      for (let depth = 0; parent !== 'root'; depth++) {
        const next = tree.get(parent)
        if (!next || depth >= 20) throw Error('Invalid task parent')
        parent = next
      }
    }
    return {
      time: events[step.revision - 1].time,
      snapshot: { id, goal, model, ...step, reason: step.reason, nodes: tasks }
    }
  })
  return { current: { ...frames.at(-1)!.snapshot, events }, frames }
}
