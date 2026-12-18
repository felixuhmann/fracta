import { defaults as defaultLimits } from './defaults.ts'
import { z } from 'zod'
import { bytesLimit, type Contract, type Files } from './contracts.ts'

export const ranges = z.strictObject({
  starts: z.int().min(1).max(200),
  nodes: z.int().min(1).max(60),
  depth: z.int().min(0).max(8),
  revisions: z.int().min(0).max(10),
  retries: z.int().min(0).max(5),
  maxBytes: z.int().min(1).max(bytesLimit),
  spending: z.number().positive().nullable(),
  running: z.int().min(1).max(8),
  outstanding: z.int().min(1).max(16),
  queueSeconds: z.int().min(1).max(1800),
  turnSeconds: z.int().min(1).max(1800)
})
export const defaults: z.infer<typeof ranges> = defaultLimits
export const limits = ranges.partial().transform((values) => ({ ...defaults, ...values }))
export const createBody = z.strictObject({
  goal: z.string().trim().min(1).max(16000),
  model: z.string().trim().min(1).max(160).optional(),
  context: z.string().trim().max(32000).optional(),
  limits: limits.prefault({})
})
export const resumeBody = z.strictObject({
  revision: z.int().positive(),
  limits: ranges.partial().optional(),
  resolution: z.string().trim().min(1).max(16000).optional(),
  affected: z.array(z.string()).min(2).max(60).optional()
})

export function initialTask({ goal, context }: z.input<typeof createBody>): Contract {
  return {
    id: 'root',
    goal,
    inputs: context ? [{ from: 'source', artifact: 'context.txt', schema: 'text-v1', timeUnit: 'none' }] : [],
    outputs: [{ artifact: 'answer.md', schema: 'markdown-v1', timeUnit: 'none' }],
    checks: ['document']
  }
}

export function inputFiles(_task: Contract, { context }: Pick<z.infer<typeof createBody>, 'context'>): Files {
  return context ? { 'context.txt': context } : {}
}
export function dependencies(task: Contract) {
  return task.inputs
}
