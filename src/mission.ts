import { z } from 'zod'
import { bytesLimit, type Contract, type Files } from './contracts.ts'
import { fixture, parseCsv } from './delivery.ts'

const ranges = z.strictObject({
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
export const defaults: z.infer<typeof ranges> = {
  starts: 40,
  nodes: 12,
  depth: 3,
  revisions: 1,
  retries: 1,
  maxBytes: bytesLimit,
  spending: null,
  running: 2,
  outstanding: 4,
  queueSeconds: 90,
  turnSeconds: 90
}
export const limits = ranges.partial().transform((values) => ({ ...defaults, ...values }))
const sources = {
  csv: z.string().max(bytesLimit).optional(),
  numbers: z.array(z.number()).min(1).max(1000).optional()
}
export const createBody = z.strictObject({
  goal: z.string().trim().min(1).max(16000),
  model: z.string().trim().min(1).max(160).optional(),
  context: z.string().trim().max(32000).optional(),
  example: z.enum(['mission', 'numbers']).optional(),
  ...sources,
  limits: limits.prefault({})
})
export const resumeBody = z.strictObject({
  revision: z.int().positive(),
  ...sources,
  limits: ranges.partial().optional(),
  resolution: z.string().trim().min(1).max(16000).optional(),
  affected: z.array(z.string()).min(2).max(60).optional()
})

export const csvFile = { from: 'source', artifact: 'flight.csv', schema: 'csv-v1', timeUnit: 's' } as const
const sample = { artifact: 'samples.json', schema: 'samples-v1', timeUnit: 's' } as const
export const telemetry = { artifact: 'flight.json', schema: 'flight-v1', timeUnit: 's' } as const
const example = { ...telemetry, artifact: 'fixture.json', from: 'source' } as const
const display = { artifact: 'view.html', schema: 'view-v1', timeUnit: 's' } as const
const analysis: Contract['checks'] = ['flight-schema', 'peak-matches-samples', 'first-temp-above-80']

export function initialTask({
  goal,
  csv,
  numbers,
  example: kind,
  context
}: z.input<typeof createBody>): Contract {
  if (csv !== undefined && numbers) throw Error('Choose one input type')
  if (!kind && !numbers && csv === undefined)
    return {
      id: 'root',
      goal,
      inputs: context
        ? [{ from: 'source', artifact: 'context.txt', schema: 'text-v1', timeUnit: 'none' }]
        : [],
      outputs: [{ artifact: 'answer.md', schema: 'markdown-v1', timeUnit: 'none' }],
      checks: ['document']
    }
  if (kind === 'numbers' || numbers) {
    return {
      id: 'root',
      goal,
      inputs: [{ from: 'source', artifact: 'numbers.json', schema: 'numbers-v1', timeUnit: 'none' }],
      outputs: [{ artifact: 'result.json', schema: 'maximum-v1', timeUnit: 'none' }],
      checks: ['maximum']
    }
  }
  return {
    id: 'root',
    goal,
    inputs: [csvFile, example],
    outputs: [{ artifact: 'index.html', schema: 'dashboard-v1', timeUnit: 's' }],
    checks: ['dashboard']
  }
}

export function inputFiles(
  task: Contract,
  input: Pick<z.infer<typeof createBody>, 'csv' | 'numbers' | 'context'>
): Files {
  const { csv, numbers } = input
  if (task.checks.includes('document')) return input.context ? { 'context.txt': input.context } : {}
  if (task.checks.includes('maximum')) {
    if (csv !== undefined) throw Error('Expected numbers')
    return numbers ? { 'numbers.json': JSON.stringify(numbers) } : {}
  }
  if (numbers) throw Error('Expected a flight CSV')
  if (csv) {
    if (Buffer.byteLength(csv) > bytesLimit) throw Error('CSV exceeds the file limit')
    parseCsv(csv)
  }
  return csv ? { 'fixture.json': fixture, 'flight.csv': csv } : { 'fixture.json': fixture }
}

export function dashboardPlan(badUnit = false): Contract[] {
  return [
    {
      id: 'telemetry',
      goal: 'Validate the log and publish flight metrics',
      inputs: [csvFile],
      outputs: [telemetry],
      checks: analysis
    },
    {
      id: 'display',
      goal: 'Prepare the offline chart using the agreed flight schema',
      inputs: [example, { ...telemetry, from: 'telemetry', timeUnit: badUnit ? 'ms' : 's' }],
      outputs: [display],
      checks: ['view']
    }
  ]
}

export function telemetryPlan(): Contract[] {
  return [
    {
      id: 'parse',
      goal: 'Parse and validate every flight log row',
      inputs: [csvFile],
      outputs: [sample],
      checks: ['samples-schema']
    },
    {
      id: 'analyze',
      goal: 'Compute peak altitude and the first reading above 80 °C',
      inputs: [{ ...sample, from: 'parse' }],
      outputs: [telemetry],
      checks: analysis
    }
  ]
}

export function dependencies(task: Contract) {
  return task.inputs.filter(
    (input) => !(input.artifact === 'flight.json' && task.outputs.some((f) => f.artifact === 'view.html'))
  )
}
