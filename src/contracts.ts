import { z } from 'zod'

import { bytesLimit } from './defaults.ts'
export { bytesLimit }
export const filenames = ['answer.md', 'context.txt'] as const
const part = z.string().regex(/^part-[a-z][a-z0-9-]{0,39}\.md$/)
export const filename = z.union([z.enum(filenames), part])
export type Files = Record<string, string>
const id = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,39}$/)
  .refine((s) => !['source', 'constructor', 'prototype'].includes(s))
const reason = z.string().trim().min(1).max(600)
export const file = z.strictObject({
  artifact: filename,
  schema: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  timeUnit: z.literal('none')
})
export const checks = ['document'] as const
export const contract = z.strictObject({
  id,
  goal: z.string().trim().min(1).max(16000),
  inputs: z.array(file.extend({ from: z.union([id, z.literal('source')]) })).max(8),
  outputs: z.array(file).min(1).max(6),
  checks: z.array(z.enum(checks)).min(1).max(8)
})
export type Contract = z.infer<typeof contract>
export const responses = {
  grader: z.discriminatedUnion('decision', [
    z.strictObject({
      decision: z.literal('ready'),
      evidence: reason,
      workstreams: z.array(z.string().trim().min(1).max(160)).min(1).max(32),
      estimatedSeconds: z.int().positive(),
      estimatedBytes: z.int().positive()
    }),
    z.strictObject({ decision: z.literal('split'), evidence: reason }),
    z.strictObject({ decision: z.literal('blocked'), evidence: reason, question: reason })
  ]),
  planner: z.strictObject({ children: z.array(contract).min(2).max(32), coverage: reason }),
  reviewer: z.strictObject({ approved: z.boolean(), evidence: reason }),
  worker: z.strictObject({ report: reason })
}
export type Grade = z.output<typeof responses.grader>
const markdown = file.extend({
  artifact: z.union([z.literal('answer.md'), part]),
  schema: z.literal('markdown-v1'),
  timeUnit: z.literal('none')
})
export const documentChild = contract.extend({
  inputs: z
    .array(
      z.union([
        markdown.extend({ from: id }),
        z.strictObject({
          from: z.literal('source'),
          artifact: z.literal('context.txt'),
          schema: z.literal('text-v1'),
          timeUnit: z.literal('none')
        })
      ])
    )
    .max(8),
  outputs: z.array(markdown).length(1),
  checks: z.array(z.literal('document')).length(1)
})
const documentPlan = responses.planner.extend({ children: z.array(documentChild).min(2).max(32) })
export function roleSchema(role: Role, task: Contract) {
  return role === 'planner' && task.checks.includes('document') ? documentPlan : responses[role]
}

export type Role = keyof typeof responses
export type Job = {
  title: string
  role: Role
  task: Contract
  revision: number
  candidate?: { goal: string; answer: string; context?: string }
  children?: Contract[]
  evidence?: string
  feedback?: string
  files: Files
  missing: string[]
  reference?: string
  clarifications?: string[]
  turnSeconds?: number
  maxBytes: number
}
export type Usage = { tokens: number; cost: number | null }
export type ToolAction =
  'search the web' | 'open a web page' | 'list files' | 'read a file' | 'write a file' | 'edit a file'
export type OutputActivity = { type: 'thinking' } | { type: 'progress'; bytes: number }
export type OutputProgress = (activity: OutputActivity) => Promise<void>
export type TurnEvent = { index: number; turnId?: string } & (
  { type: 'queued' | 'started' } | { type: 'tool'; actions?: ToolAction[] } | OutputActivity
)
export type Outcome = {
  status: 'completed' | 'failed' | 'cancelled'
  text: string
  files: Files
  usage?: Usage
}
export interface Session {
  id: string
  wait(startIndex: number, event: (e: TurnEvent) => Promise<void>): Promise<Outcome>
  stop(): Promise<void>
}
export type Publication = {
  key: string
  name: string
  content: string
  mime: string
  runId: string
  nodeId: string
  revision: number
  digest: string
  sessionId?: string
}
export type Admission = { owner: string; model?: string; running: number }
export interface Driver {
  open(job: Job, admission: Admission): Promise<Session>
  recover(job: Job, sessionId?: string, admission?: Admission): Promise<Session | null>
  publish(file: Publication): Promise<void>
}
export function reply<R extends Role>(role: R, text: string): z.output<(typeof responses)[R]> {
  if (!text || Buffer.byteLength(text) > 32768) throw Error('Missing or oversized role response')
  try {
    return responses[role].parse(JSON.parse(text)) as z.output<(typeof responses)[R]>
  } catch {
    throw Error('Invalid ' + role + ' JSON')
  }
}
