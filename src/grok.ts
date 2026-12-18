import { documentGuide } from './document-guide.ts'
import type { ChannelHandlerArgs, ChannelSession } from '@grok/agent-sdk'
import { z } from 'zod'
import { dependencies } from './mission.ts'
import {
  bytesLimit,
  filename,
  roleSchema,
  type Driver,
  type Files,
  type Job,
  type Outcome,
  type Publication,
  type Session,
  type ToolAction,
  type TurnEvent
} from './contracts.ts'

const eventEnvelope = z.object({
  sessionId: z.string(),
  index: z.int().nonnegative(),
  turnId: z.string().optional(),
  type: z.string(),
  data: z.unknown()
})
const toolCalls = z.object({ calls: z.array(z.object({ toolName: z.string() })) })
const toolActions = new Map<string, ToolAction>([
  ['websearch', 'search the web'],
  ['webfetch', 'open a web page'],
  ['ls', 'list files'],
  ['read', 'read a file'],
  ['write', 'write a file'],
  ['edit', 'edit a file'],
  ['strreplace', 'edit a file']
])
const completion = z.object({
  result: z.string().optional(),
  usage: z.object({ inputTokens: z.int().nonnegative(), outputTokens: z.int().nonnegative() }).optional()
})
const listing = z.object({
  sessions: z.array(
    z.object({
      sessionId: z.string(),
      channelId: z.string(),
      title: z.string().optional(),
      turnCount: z.int(),
      running: z.boolean()
    })
  )
})

export function message({ files: _files, role, ...job }: Job) {
  return JSON.stringify({
    role,
    replySchema: z.toJSONSchema(roleSchema(role, job.task)),
    job,
    guide: documentGuide
  })
}

function workspace(job: Job) {
  const files: Files = {}
  if (job.role !== 'worker') return files
  for (const { artifact } of job.task.outputs) filename.parse(artifact)
  for (const input of dependencies(job.task)) {
    const name = filename.parse(input.artifact)
    const content = job.files[name]
    if (content === undefined) throw Error('Missing worker input ' + name)
    if (Buffer.byteLength(content) > bytesLimit) throw Error('Oversized worker input')
    files[name] = content
  }
  return files
}

type Terminal = z.infer<typeof completion> & { usedTool: boolean; status: Outcome['status'] }

async function follow(
  session: ChannelSession,
  startIndex: number,
  emit: (e: TurnEvent) => Promise<void>
): Promise<Terminal> {
  const reader = (await session.getEventStream({ startIndex })).getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let next = startIndex
  let usedTool = false
  try {
    for (;;) {
      const { value, done } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split('\n')
      pending = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        const { sessionId, index, turnId, type, data } = eventEnvelope.parse(JSON.parse(line))
        if (sessionId !== session.id) throw Error('Wrong session in event stream')
        if (index < next) continue
        next = index + 1
        if (type === 'turn.completed') return { usedTool, status: 'completed', ...completion.parse(data) }
        if (type === 'turn.failed') {
          const cancelled = z.object({ status: z.literal('cancelled') }).safeParse(data).success
          return { usedTool, status: cancelled ? 'cancelled' : 'failed' }
        }
        if (type === 'actions.requested') {
          usedTool = true
          const batch = toolCalls.safeParse(data)
          const actions = new Set<ToolAction>()
          for (const call of batch.data?.calls ?? []) {
            const action = toolActions.get(call.toolName.toLowerCase())
            if (action) actions.add(action)
          }
          await emit({ type: 'tool', index, turnId, ...(actions.size && { actions: [...actions] }) })
        } else if (type === 'turn.queued' || type === 'turn.started') {
          await emit({ type: type === 'turn.queued' ? 'queued' : 'started', index, turnId })
        }
      }
      if (done) throw Error('Grok stream ended before the turn did')
    }
  } finally {
    await reader.cancel()
  }
}

export class GrokDriver implements Driver {
  constructor(
    private args: Pick<ChannelHandlerArgs, 'send' | 'getSession' | 'callTool' | 'artifacts'>,
    private baseUrl: string,
    private token: string
  ) {}

  private async request(path: string, method = 'GET'): Promise<unknown> {
    const response = await fetch(this.baseUrl + '/v1/' + path, {
      method,
      headers: { Authorization: 'Bearer ' + this.token },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw Error('Grok request failed with status ' + response.status)
    return response.json()
  }

  async open(job: Job): Promise<Session> {
    const handle = await this.args.send(message(job), { title: job.title, workspaceFiles: workspace(job) })
    if (!handle.isNew) throw Error('Expected a fresh Grok session')
    return this.bind(job, handle)
  }

  async recover(job: Job, sessionId?: string): Promise<Session | null> {
    const { sessions } = listing.parse(await this.request('sessions'))
    const matches = sessions.filter((s) => s.channelId === 'fracta' && s.title === job.title)
    if (matches.length === 0) return null
    const [entry] = matches
    if (matches.length !== 1 || entry.turnCount !== 1 || (sessionId && entry.sessionId !== sessionId))
      throw Error('Ambiguous Grok admission')
    const handle = await this.args.getSession(entry.sessionId)
    if (!handle || handle.info.title !== job.title) return null

    // An idle session restored after a crash can have no terminal event. Its live stream never closes.
    const snapshot = z
      .object({ events: z.array(eventEnvelope) })
      .parse(await this.request('session/' + encodeURIComponent(handle.id) + '/events?format=json'))
    const prompt = snapshot.events.find((e) => e.type === 'message.received')
    if (
      prompt?.sessionId !== handle.id ||
      !z.object({ text: z.literal(message(job)) }).safeParse(prompt.data).success
    )
      throw Error('Grok attempt does not match the recorded request')
    if (
      !entry.running &&
      !snapshot.events.some((e) => e.type === 'turn.completed' || e.type === 'turn.failed')
    )
      throw Error('Grok session was interrupted without a terminal event')
    return this.bind(
      job,
      handle,
      snapshot.events.some((e) => e.type === 'actions.requested')
    )
  }

  private async cost(id: string) {
    try {
      const price = z
        .object({
          sessionId: z.literal(id),
          source: z.enum(['usage', 'catalog']),
          costUsd: z.number().nonnegative()
        })
        .parse(await this.request('session/' + encodeURIComponent(id) + '/cost'))
      return price.costUsd
    } catch {
      return null
    }
  }

  private bind(job: Job, handle: ChannelSession, previousTool = false): Session {
    const { id } = handle
    let stopped = false
    return {
      id,
      stop: async () => {
        stopped = true
        const result = await this.request('session/' + encodeURIComponent(id) + '/stop', 'POST')
        z.object({ ok: z.literal(true), interrupted: z.boolean() }).parse(result)
      },
      wait: async (startIndex, emit): Promise<Outcome> => {
        const terminal = await follow(handle, startIndex, emit)
        const done = await handle.waitForCompletion()
        const tokens = done.usage ?? terminal.usage
        const usage = {
          tokens: tokens ? tokens.inputTokens + tokens.outputTokens : 0,
          cost: await this.cost(id)
        }
        const empty = { text: '', files: {}, usage }
        if (stopped || terminal.status === 'cancelled' || done.status === 'cancelled')
          return { ...empty, status: 'cancelled' }
        if (
          terminal.status === 'failed' ||
          done.status === 'error' ||
          (job.role !== 'worker' && (previousTool || terminal.usedTool))
        )
          return { ...empty, status: 'failed' }
        const text = done.result ?? terminal.result ?? ''
        try {
          const files = job.role === 'worker' ? await this.outputs(job, id) : {}
          return stopped ? { ...empty, status: 'cancelled' } : { status: 'completed', text, files, usage }
        } catch {
          return { ...empty, status: stopped ? 'cancelled' : 'failed' }
        }
      }
    }
  }

  private async outputs(job: Job, sessionId: string) {
    const call = async (tool: 'Read' | 'LS', path: string) => {
      const outcome = await this.args.callTool(tool, { path }, { sessionId })
      if (outcome.isError || outcome.scratchWorkspace || outcome.sessionId !== sessionId)
        throw Error('Cannot retrieve session output')
      return z.object({ status: z.literal('success'), value: z.unknown() }).parse(outcome.result).value
    }
    // The pinned SDK lists regular files only. Read alone follows links within the workspace.
    const { directoryTreeRoot } = z
      .object({
        directoryTreeRoot: z.object({ childrenFiles: z.array(z.object({ name: z.string() })) })
      })
      .parse(await call('LS', '.'))
    const files: Files = {}
    let remaining = Math.min(job.maxBytes, bytesLimit)
    for (const output of job.task.outputs) {
      const name = filename.parse(output.artifact)
      if (!directoryTreeRoot.childrenFiles.some((file) => file.name === name))
        throw Error('Missing output file')
      const { content, fileSize } = z
        .object({
          content: z.string(),
          fileSize: z.int().nonnegative().optional()
        })
        .parse(await call('Read', name))
      const size = Buffer.byteLength(content)
      remaining -= size
      if (remaining < 0 || (fileSize !== undefined && fileSize !== size)) throw Error('Invalid output size')
      files[name] = content
    }
    return files
  }

  async publish({ key, name, content, mime, runId, nodeId, revision, digest, sessionId }: Publication) {
    await this.args.artifacts.tag({
      kind: 'output',
      key,
      title: name,
      contents: content,
      contentType: mime,
      sessionId,
      data: { runId, nodeId, revision, name, digest }
    })
  }
}
