import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import {
  bytesLimit,
  filename,
  reply,
  responses,
  roleSchema,
  type Files,
  type Job,
  type Outcome
} from './contracts.ts'

const catalog = z.object({
  models: z.array(
    z.object({
      id: z.string().trim().min(1).max(160),
      input_modalities: z.array(z.string()),
      output_modalities: z.array(z.string())
    })
  )
})
const completion = z.object({
  choices: z.array(z.unknown()),
  usage: z
    .object({ total_tokens: z.int().nonnegative(), cost_in_usd_ticks: z.int().nonnegative().nullish() })
    .nullish()
})
const choice = z.object({
  finish_reason: z.literal('stop').optional(),
  message: z.object({ content: z.string(), tool_calls: z.array(z.never()).nullish() })
})

async function request(
  key: string,
  path: 'language-models' | 'chat/completions',
  signal: AbortSignal,
  body?: string
): Promise<unknown> {
  const response = await fetch('https://api.x.ai/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal,
    body
  })
  if (!response.ok) throw Error('xAI request failed')
  return response.json()
}

export async function listModels(key: string): Promise<string[]> {
  try {
    const { models } = catalog.parse(await request(key, 'language-models', AbortSignal.timeout(10_000)))
    const text = models.filter(
      (m) => m.input_modalities.includes('text') && m.output_modalities.includes('text')
    )
    return [...new Set(text.map((m) => m.id))]
  } catch {
    throw Error('Could not load xAI models')
  }
}

function workerSchema({ task, maxBytes }: Job) {
  const [output] = task.outputs
  if (task.outputs.length !== 1 || !filename.parse(output.artifact).endsWith('.md'))
    throw Error('Expected one Markdown output')
  const document = z
    .string()
    .refine((s) => s.trim().length > 0 && Buffer.byteLength(s) <= Math.min(maxBytes, bytesLimit))
  return responses.worker.extend({ files: z.strictObject({ [output.artifact]: document }) })
}

function inputs({ role, files, task }: Job) {
  if (role !== 'worker' && role !== 'reviewer') return
  const declared: Files = {}
  for (const input of task.inputs) {
    const name = filename.parse(input.artifact)
    const content = files[name]
    if (content === undefined && role === 'reviewer') continue
    if (content === undefined || Buffer.byteLength(content) > bytesLimit) throw Error('Invalid input')
    declared[name] = content
  }
  return declared
}

function prompt(job: Job, schema: z.ZodType) {
  const { title: _title, files: _files, role, candidate, ...details } = job
  return JSON.stringify({
    role,
    replySchema: z.toJSONSchema(schema),
    job: {
      ...details,
      candidate: role === 'reviewer' ? candidate : undefined,
      files: inputs(job)
    }
  })
}

export type Recorder = (title: string, field: 'request' | 'response', body: unknown) => Promise<void>
export async function complete(
  key: string,
  model: string,
  job: Job,
  signal: AbortSignal,
  record?: Recorder
): Promise<Outcome> {
  let usage: Outcome['usage']
  try {
    signal.throwIfAborted()
    const worker = job.role === 'worker' ? workerSchema(job) : undefined
    const content = prompt(job, worker ?? roleSchema(job.role, job.task))
    let policy = await readFile(new URL('../agent/bot/instructions.md', import.meta.url), 'utf8')
    if (worker)
      policy +=
        '\nThere are no file tools. Read declared inputs from job.files. Return one JSON object with report and files. Put the complete Markdown text under the exact declared filename in files.'
    const messages = [
      { role: 'system', content: policy },
      { role: 'user', content }
    ]
    signal.throwIfAborted()
    const payload = { model, messages }
    await record?.(job.title, 'request', payload)
    const raw = await request(key, 'chat/completions', signal, JSON.stringify(payload))
    await record?.(job.title, 'response', raw)
    const result = completion.parse(raw)
    const ticks = result.usage?.cost_in_usd_ticks
    usage = { tokens: result.usage?.total_tokens ?? 0, cost: ticks == null ? null : ticks / 10_000_000_000 }
    signal.throwIfAborted()
    const text = choice.parse(result.choices[0]).message.content
    if (worker) {
      const { report, files } = worker.parse(JSON.parse(text))
      return { status: 'completed', text: JSON.stringify({ report }), files, usage }
    }
    reply(job.role, text)
    return { status: 'completed', text, files: {}, usage }
  } catch {
    const status = signal.aborted ? 'cancelled' : 'failed'
    return { status, text: '', files: {}, ...(usage && { usage }) }
  }
}
