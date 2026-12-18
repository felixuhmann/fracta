import { z } from 'zod'

export const bytesLimit = 128 * 1024
export const filenames = [
  'flight.csv',
  'fixture.json',
  'samples.json',
  'flight.json',
  'view.html',
  'index.html',
  'result.json',
  'numbers.json'
] as const
export type Files = Partial<Record<(typeof filenames)[number], string>>
const id = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,39}$/)
  .refine((s) => !['source', 'constructor', 'prototype'].includes(s))
const reason = z.string().trim().min(1).max(600)
export const file = z.strictObject({
  artifact: z.enum(filenames),
  schema: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  timeUnit: z.enum(['s', 'ms', 'none'])
})
export const checks = [
  'samples-schema',
  'flight-schema',
  'peak-matches-samples',
  'first-temp-above-80',
  'view',
  'dashboard',
  'maximum'
] as const
export const contract = z.strictObject({
  id,
  goal: reason,
  inputs: z.array(file.extend({ from: z.union([id, z.literal('source')]) })).max(8),
  outputs: z.array(file).min(1).max(6),
  checks: z.array(z.enum(checks)).min(1).max(8)
})
export type Contract = z.infer<typeof contract>
export const responses = {
  grader: z.discriminatedUnion('decision', [
    z.strictObject({ decision: z.literal('ready'), evidence: reason, estimatedBytes: z.int().positive() }),
    z.strictObject({ decision: z.literal('split'), evidence: reason }),
    z.strictObject({ decision: z.literal('blocked'), evidence: reason, question: reason })
  ]),
  planner: z.strictObject({ children: z.array(contract).min(2).max(32), coverage: reason }),
  reviewer: z.strictObject({ approved: z.boolean(), evidence: reason }),
  worker: z.strictObject({ report: reason })
}
export type Role = keyof typeof responses
export type Job = {
  title: string
  role: Role
  task: Contract
  revision: number
  children?: Contract[]
  evidence?: string
  feedback?: string
  files: Files
  missing: string[]
  maxBytes: number
}
export type Usage = { tokens: number; cost: number | null }
export type TurnEvent = { index: number; type: 'queued' | 'started' | 'tool'; turnId?: string }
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
export interface Driver {
  open(job: Job): Promise<Session>
  recover(job: Job, sessionId?: string): Promise<Session | null>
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
