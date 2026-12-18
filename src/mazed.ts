import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Run } from './state.ts'

const mcpDefault = 'https://mcp.mazed.ai/mcp'
const apiDefault = 'https://api.mazed.ai/v1'

export async function loadEnv(file = '.env') {
  const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match || process.env[match[1]] !== undefined) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
      value = value.slice(1, -1)
    process.env[match[1]] = value
  }
}

export function suggest(problem: string) {
  const text = problem.toLowerCase()
  if (text.includes('supply') || text.includes('missing') || text.includes('waiting for a source'))
    return 'Provide the missing source, and say anything that attempt should take into account.'
  if (text.includes('correction limit'))
    return 'The automatic revision is used up. Confirm the change to make, or say to stop this branch.'
  if (text.includes('timed out')) return 'Retry this task once, or say stop.'
  if (text.includes('spending') || text.includes('cost estimate'))
    return 'Raise the spending limit, or stop the run. Say which.'
  if (text.includes('session start') || text.includes('no session'))
    return 'Raise the session-start limit, or stop the run. Say which.'
  if (text.includes('depth')) return 'Raise the split depth, or finish this task in one session. Say which.'
  if (text.includes('uncertain')) return 'Reconcile the session, then say retry.'
  if (text.includes('millisecond'))
    return 'Use one time unit on every branch. Seconds matches the log. Say seconds, milliseconds, or another unit.'
  return 'Say whether to follow that approach, or what to do instead.'
}

export function callerWords(transcript: { role: string; text: string }[] | undefined) {
  const text = (transcript ?? [])
    .filter((line) => line.role === 'end_user')
    .map((line) => line.text.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 12000)
  return text || null
}

export function statusBrief(run: Run) {
  const lines = Object.values(run.nodes).map((n) =>
    [n.task.id, n.status, n.role, n.question].filter(Boolean).join(' · ')
  )
  const problem =
    run.consultation?.problem ?? (run.status === 'paused' || run.status === 'blocked' ? run.reason : '')
  const suggestion = run.consultation?.suggestion
  return [
    'You are the Fracta phone agent for the run below. Use only these facts.',
    'Goal: ' + run.nodes.root.task.goal,
    'Run: ' + run.status,
    'Tasks:',
    ...lines,
    'If the caller asks for a status report, summarize the goal, the run state and each task. Do not invent progress or results.',
    problem ? 'Open problem: ' + problem : 'There is no open problem.',
    suggestion ? 'Suggested resolution: ' + suggestion : '',
    suggestion
      ? 'You called because of that problem. Say the problem and the suggested resolution, then ask what they want done. Stop after they answer. Do not say the fix has started. Their words are the decision.'
      : 'If they only wanted a status report, give it and end the call.'
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 8000)
}

type Config = { key: string; agentId: string; phone: string; mcp: string; api: string }
type Tool = {
  name: string
  description?: string
  inputSchema?: { properties?: Record<string, unknown> }
}
type Call = { id: string; status: string; session_id: string | null }
type SessionDetail = { transcript?: { role: string; text: string }[] }

function configFrom(env: NodeJS.ProcessEnv): Config | null {
  const key = env.MAZED_API_KEY?.trim() ?? ''
  const agentId = env.MAZED_AGENT_ID?.trim() ?? ''
  const phone = env.MAZED_PHONE?.trim() ?? ''
  if (!key || !/^prj_[0-9a-z]{12}$/.test(agentId) || !/^\+[1-9]\d{7,14}$/.test(phone)) return null
  return {
    key,
    agentId,
    phone,
    mcp: env.MAZED_MCP_URL?.trim() || mcpDefault,
    api: env.MAZED_API_URL?.trim() || apiDefault
  }
}

export class MazedError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

export interface Voice {
  readonly configured: boolean
  sync(run: Run): Promise<void>
  discuss(run: Run, onCall: (callId: string) => void): Promise<string | null>
}

export class Mazed implements Voice {
  private config: Config | null
  private chain = Promise.resolve()
  private sessionId = ''
  private rpcId = 0
  private tools: Tool[] | null = null
  private deployed = ''
  private timer: NodeJS.Timeout | undefined
  private queued: Run | undefined
  constructor(
    env: NodeJS.ProcessEnv,
    private fetchImpl: typeof fetch = fetch,
    private wait: (ms: number) => Promise<void> = sleep
  ) {
    this.config = configFrom(env)
    if (!this.config && env.MAZED_API_KEY?.trim())
      console.error('Mazed needs MAZED_API_KEY, MAZED_AGENT_ID (prj_…) and MAZED_PHONE (+E.164) in .env')
  }
  get configured() {
    return this.config !== null
  }
  sync(run: Run) {
    if (!this.config) return Promise.resolve()
    this.queued = run
    if (this.timer) return Promise.resolve()
    this.timer = setTimeout(() => {
      this.timer = undefined
      const next = this.queued
      this.queued = undefined
      if (!next) return
      void this.enqueue(() => this.publish(statusBrief(next))).catch((error: Error) =>
        console.error('Mazed status sync failed', error.message)
      )
    }, 1500)
    this.timer.unref()
    return Promise.resolve()
  }
  discuss(run: Run, onCall: (callId: string) => void) {
    return this.enqueue(async () => {
      await this.publish(statusBrief(run))
      let callId = run.consultation?.callId
      if (!callId) {
        callId = (await this.placeCall()).id
        onCall(callId)
      }
      return this.waitForCaller(callId)
    })
  }
  private enqueue<T>(work: () => Promise<T>) {
    const job = this.chain.then(work)
    this.chain = job.then(
      () => undefined,
      () => undefined
    )
    return job
  }
  private async publish(text: string) {
    const config = this.config
    if (!config || text === this.deployed) return
    const put = async () => {
      const current = await this.api<{ revision: number; spec: Record<string, unknown> }>(
        'GET',
        '/agents/' + config.agentId + '/spec'
      )
      const spec = structuredClone(current.spec)
      if (!paint(spec, text)) return current.revision
      await this.api('PUT', '/agents/' + config.agentId + '/spec', { spec, revision: current.revision })
      return current.revision
    }
    try {
      await put()
    } catch (error) {
      if (!(error instanceof MazedError) || error.status !== 409) throw error
      await put()
    }
    await this.api('POST', '/agents/' + config.agentId + '/deploy')
    this.deployed = text
  }
  private async placeCall(): Promise<Call> {
    const config = this.config!
    const tool = (await this.toolList()).find(
      (item) =>
        /call/i.test(item.name + (item.description ?? '')) &&
        /create|place|start|dial|outbound/i.test(item.name + (item.description ?? ''))
    )
    if (tool) {
      const result = await this.callTool(tool, { agent_id: config.agentId, to: config.phone })
      const id = callId(result)
      if (id) return { id, status: 'pending', session_id: null }
    }
    return this.api<Call>('POST', '/calls', { agent_id: config.agentId, to: config.phone })
  }
  private async waitForCaller(callId: string) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const call = await this.readCall(callId)
      if (call.status === 'pending') {
        await this.wait(2000)
        continue
      }
      if (call.status !== 'completed' || !call.session_id) return null
      const session = await this.readSession(call.session_id)
      return callerWords(session.transcript)
    }
    return null
  }
  private async readCall(id: string): Promise<Call> {
    const tool = (await this.toolList()).find((item) => {
      const name = item.name + (item.description ?? '')
      return /call/i.test(name) && /get|read|retrieve|fetch/i.test(name) && !/create|place|list/i.test(name)
    })
    if (tool) {
      const result = await this.callTool(tool, { call_id: id, id })
      const found = asCall(result, id)
      if (found) return found
    }
    return this.api<Call>('GET', '/calls/' + id)
  }
  private async readSession(id: string): Promise<SessionDetail> {
    const tool = (await this.toolList()).find((item) => {
      const name = item.name + (item.description ?? '')
      return /session/i.test(name) && /get|read|retrieve|fetch/i.test(name) && !/list|create|end/i.test(name)
    })
    if (tool) {
      const result = await this.callTool(tool, { session_id: id, id })
      const transcript = findTranscript(result)
      if (transcript) return { transcript }
    }
    return this.api<SessionDetail>('GET', '/sessions/' + id)
  }
  private async toolList() {
    if (this.tools) return this.tools
    try {
      await this.rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'fracta', version: '1' }
      })
      await this.rpc('notifications/initialized')
      const listed = await this.rpc('tools/list')
      this.tools = ((listed as { tools?: Tool[] } | null)?.tools ?? []) as Tool[]
    } catch (error) {
      this.tools = []
      console.error('Mazed MCP unavailable', error instanceof Error ? error.message : 'Unknown')
    }
    return this.tools
  }
  private async callTool(tool: Tool, values: Record<string, string>) {
    const keys = Object.keys(tool.inputSchema?.properties ?? {})
    const args: Record<string, string> = {}
    const source = keys.length ? keys : Object.keys(values)
    for (const key of source) {
      if (values[key]) args[key] = values[key]
      else if (/agent/i.test(key)) args[key] = values.agent_id
      else if (/session/i.test(key)) args[key] = values.session_id
      else if (/call/i.test(key)) args[key] = values.call_id
      else if (/to|phone|number/i.test(key)) args[key] = values.to
    }
    const result = await this.rpc('tools/call', { name: tool.name, arguments: args })
    return unwrap(result)
  }
  private async rpc(method: string, params?: unknown) {
    const config = this.config!
    const notify = method.startsWith('notifications/')
    const res = await this.fetchImpl(config.mcp, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + config.key,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {})
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        ...(notify ? {} : { id: ++this.rpcId }),
        method,
        ...(params === undefined ? {} : { params })
      })
    })
    const session = res.headers.get('mcp-session-id')
    if (session) this.sessionId = session
    if (notify && (res.status === 202 || res.status === 204)) return null
    const body = (await readBody(res)) as { error?: { message?: string }; result?: unknown } | null
    if (!res.ok || body?.error) throw new MazedError(body?.error?.message ?? 'Mazed MCP error', res.status)
    return body && 'result' in body ? body.result : body
  }
  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const config = this.config!
    const res = await this.fetchImpl(config.api + path, {
      method,
      headers: {
        authorization: 'Bearer ' + config.key,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    })
    if (!res.ok) throw await errorFrom(res)
    if (res.status === 204) return undefined as T
    const text = await res.text()
    return (text ? JSON.parse(text) : undefined) as T
  }
}

function paint(spec: Record<string, unknown>, text: string) {
  let found = false
  let changed = false
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    const block = value as Record<string, unknown>
    if (block.kind === 'conversation.agent') {
      found = true
      if (block.instructions !== text) {
        block.instructions = text
        changed = true
      }
    }
    for (const child of Object.values(block)) visit(child)
  }
  visit(spec.blocks)
  visit(spec.groups)
  if (!found) throw new MazedError('The Mazed agent needs a conversation block', 422)
  return changed
}

async function readBody(res: Response) {
  const raw = await res.text()
  if (!raw) return null
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const data = raw
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]')
    const last = data.at(-1)
    return last ? (JSON.parse(last) as unknown) : null
  }
  return JSON.parse(raw) as unknown
}

async function errorFrom(res: Response) {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
  return new MazedError(body?.error?.message ?? 'Mazed request failed', res.status)
}

function unwrap(result: unknown) {
  if (!result || typeof result !== 'object') return result
  const content = (result as { content?: { type?: string; text?: string }[] }).content
  const text = content?.find((item) => item.type === 'text')?.text
  if (!text) return result
  try {
    return JSON.parse(text) as unknown
  } catch {
    return result
  }
}

function callId(value: unknown): string | undefined {
  const found = walk(value, (item) =>
    typeof item === 'string' && /^call_[0-9a-z]{12}$/.test(item) ? item : undefined
  )
  return found
}

function asCall(value: unknown, id: string): Call | undefined {
  const status = walk(value, (item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return
    const record = item as Record<string, unknown>
    if (record.id === id && typeof record.status === 'string')
      return {
        id,
        status: record.status,
        session_id: typeof record.session_id === 'string' ? record.session_id : null
      }
  })
  return status
}

function findTranscript(value: unknown) {
  return walk(value, (item) => {
    if (!Array.isArray(item) || !item.length) return
    if (item.every((line) => line && typeof line === 'object' && 'role' in line && 'text' in line))
      return item as { role: string; text: string }[]
  })
}

function walk<T>(
  value: unknown,
  pick: (item: unknown) => T | undefined,
  seen = new Set<unknown>()
): T | undefined {
  const found = pick(value)
  if (found !== undefined) return found
  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  for (const child of Object.values(value)) {
    const nested = walk(child, pick, seen)
    if (nested !== undefined) return nested
  }
}
