import { readFile } from 'node:fs/promises'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { z } from 'zod'
import {
  bytesLimit,
  filename,
  parseReply,
  reply,
  responses,
  roleSchema,
  type Files,
  type Job,
  type Outcome,
  type OutputProgress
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
  id: z.string().optional(),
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
): Promise<Response> {
  // Errors are shown to the model on retry, so never include the key or upstream body.
  const response = await fetch('https://api.x.ai/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal,
    body
  }).catch(() => {
    throw Error('xAI request could not be sent')
  })
  if (!response.ok) throw Error('xAI request failed with status ' + response.status)
  return response
}

export async function listModels(key: string): Promise<string[]> {
  try {
    const response = await request(key, 'language-models', AbortSignal.timeout(10_000))
    const { models } = catalog.parse(await response.json())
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

const deltaChoice = z.object({
  index: z.literal(0).optional(),
  finish_reason: z.string().nullish(),
  delta: z.object({
    content: z.string().nullish(),
    reasoning_content: z.string().nullish().transform(Boolean),
    tool_calls: z.array(z.never()).nullish()
  })
})

type Billing = z.infer<typeof completion>['usage']

async function readStream(
  response: Response,
  signal: AbortSignal,
  onUsage: (usage: Billing) => void,
  progress?: OutputProgress
) {
  const maxBytes = bytesLimit * 8
  if (!response.body) throw Error('Missing stream')
  const stream = response.body
    .pipeThrough(new TextDecoderStream('utf-8', { fatal: true }), { signal })
    .pipeThrough(new EventSourceParserStream({ onError: 'terminate', maxBufferSize: maxBytes }))
  let id: string | undefined
  let thinking = false
  let usage: Billing
  let content = ''
  let bytes = 0
  let state: 'receiving' | 'stopped' | 'invalid' = 'receiving'
  let updates = 0
  let nextUpdate = 0
  let timer: NodeJS.Timeout | undefined
  let pending: Promise<void> | undefined
  function report() {
    timer = undefined
    if (signal.aborted || state === 'invalid') return
    updates++
    nextUpdate = performance.now() + 1000 * 2 ** Math.floor(updates / 6)
    return progress?.({ type: 'progress', bytes })
  }
  try {
    for await (const { data } of stream) {
      if (data === '[DONE]') {
        if (state !== 'stopped') throw Error('Incomplete response')
        return {
          ...(id && { id }),
          choices: [{ finish_reason: 'stop', message: { content } }],
          usage: usage ?? null
        }
      }
      const frame = completion.parse(JSON.parse(data))
      id ??= frame.id
      if (frame.usage) {
        usage = frame.usage
        onUsage(usage)
      }
      signal.throwIfAborted()
      if (!frame.choices.length && frame.usage) continue
      const part = deltaChoice.safeParse(frame.choices[0])
      if (state !== 'receiving' || frame.choices.length !== 1 || !part.success) {
        state = 'invalid'
        continue
      }
      if (part.data.finish_reason != null) {
        if (part.data.finish_reason !== 'stop') {
          state = 'invalid'
          continue
        }
        state = 'stopped'
      }
      const fragment = part.data.delta.content
      if (!fragment) {
        if (!thinking && !bytes && part.data.delta.reasoning_content) {
          thinking = true
          await progress?.({ type: 'thinking' })
        }
        continue
      }
      bytes += Buffer.byteLength(fragment)
      if (bytes > maxBytes) {
        state = 'invalid'
        continue
      }
      content += fragment
      if (!progress || timer || updates >= 36) continue
      await pending
      const delay = nextUpdate - performance.now()
      if (delay <= 0) await report()
      else
        timer = setTimeout(() => {
          pending = report()?.catch(() => {
            state = 'invalid'
          })
        }, delay)
    }
    throw Error('Interrupted response')
  } finally {
    clearTimeout(timer)
    await pending
  }
}

export type Recorder = (title: string, field: 'request' | 'response', body: unknown) => Promise<void>
export async function complete(
  key: string,
  model: string,
  job: Job,
  signal: AbortSignal,
  record?: Recorder,
  progress?: OutputProgress
): Promise<Outcome> {
  let usage: Outcome['usage']
  function account(bill: Billing) {
    const ticks = bill?.cost_in_usd_ticks
    usage = { tokens: bill?.total_tokens ?? 0, cost: ticks == null ? null : ticks / 10_000_000_000 }
  }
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
    const payload = {
      model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: 'json_object' }
    }
    await record?.(job.title, 'request', payload)
    const response = await request(key, 'chat/completions', signal, JSON.stringify(payload))
    const raw = response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')
      ? await readStream(response, signal, account, progress)
      : await response.json()
    const result = completion.parse(raw)
    account(result.usage)
    await record?.(job.title, 'response', raw)
    signal.throwIfAborted()
    const first = result.choices[0] as { finish_reason?: string } | undefined
    if (first?.finish_reason === 'length') throw Error('Reply was cut off at the model output limit')
    const text = choice.parse(first).message.content
    if (worker) {
      const { report, files } = parseReply('worker', worker, text)
      return { status: 'completed', text: JSON.stringify({ report }), files, usage }
    }
    reply(job.role, text)
    return { status: 'completed', text, files: {}, usage }
  } catch (error) {
    if (signal.aborted) return { status: 'cancelled', text: '', files: {}, ...(usage && { usage }) }
    // A SyntaxError message can quote the upstream body, so replace it.
    const reason = error instanceof SyntaxError ? 'xAI returned malformed JSON' : (error as Error).message
    return { status: 'failed', text: '', files: {}, error: reason, ...(usage && { usage }) }
  }
}
