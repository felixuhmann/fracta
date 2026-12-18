import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Run } from './state.ts'
import {
  accessToken,
  meetUrl,
  openLiveKitRoom,
  ownerIdentity,
  workerIdentity,
  type JoinedRoom,
  type OpenRoom
} from './livekit.ts'

const perceptDefault = 'https://percept.mazed.ai'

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

type Config = {
  key: string
  url: string
  apiKey: string
  secret: string
  base: string
  agent: string
}

function configFrom(env: NodeJS.ProcessEnv): { config: Config | null; warning: string | null } {
  const key = env.MAZED_API_KEY?.trim() ?? ''
  const url = env.LIVEKIT_URL?.trim() ?? ''
  const apiKey = env.LIVEKIT_API_KEY?.trim() ?? ''
  const secret = env.LIVEKIT_API_SECRET?.trim() ?? ''
  if (!key && !url && !apiKey && !secret) return { config: null, warning: null }
  if (!key || !url || !apiKey || !secret)
    return {
      config: null,
      warning: 'Percept needs MAZED_API_KEY, LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET in .env'
    }
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    return { config: null, warning: 'LIVEKIT_URL must be a wss:// WebSocket URL' }
  }
  if (!url.startsWith('wss://') || host === 'localhost' || host === '127.0.0.1' || host === '::1')
    return {
      config: null,
      warning: 'LIVEKIT_URL must be the public project URL, wss://<project>.livekit.cloud'
    }
  return {
    config: {
      key,
      url,
      apiKey,
      secret,
      base: (env.MAZED_API_URL?.trim() || perceptDefault).replace(/\/$/, ''),
      agent: env.MAZED_AGENT?.trim() || ''
    },
    warning: null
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
  discuss(run: Run, onCall: (callId: string, joinUrl?: string) => void): Promise<string | null>
  report?(run: Run, onReady: (joinUrl: string) => void): Promise<string | null>
}

function gate() {
  let resolve: () => void = () => {}
  let settled = false
  const promise = new Promise<void>((done) => {
    resolve = () => {
      if (settled) return
      settled = true
      done()
    }
  })
  return {
    promise,
    resolve,
    get settled() {
      return settled
    }
  }
}

function roomName(id: string) {
  const clean = id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
  return 'fracta-' + (clean || 'run')
}

export class Mazed implements Voice {
  private config: Config | null
  private decisionChain = Promise.resolve()
  private statusChain = Promise.resolve()
  constructor(
    env: NodeJS.ProcessEnv,
    private options: { fetch?: typeof fetch; openRoom?: OpenRoom; quietMs?: number } = {}
  ) {
    const parsed = configFrom(env)
    this.config = parsed.config
    if (parsed.warning) console.error(parsed.warning)
  }
  get configured() {
    return this.config !== null
  }
  sync(_run: Run) {
    return Promise.resolve()
  }
  discuss(run: Run, onCall: (callId: string, joinUrl?: string) => void) {
    return this.enqueue('decisionChain', () => this.consult(run, onCall, roomName(run.id)))
  }
  report(run: Run, onReady: (joinUrl: string) => void) {
    return this.enqueue('statusChain', () =>
      this.consult(
        run,
        (_id, url) => {
          if (url) onReady(url)
        },
        roomName(run.id) + '-status'
      )
    )
  }
  private enqueue<T>(chain: 'decisionChain' | 'statusChain', task: () => Promise<T>) {
    const run = this[chain].then(task, task)
    this[chain] = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }
  private async consult(run: Run, onCall: (callId: string, joinUrl?: string) => void, name: string) {
    const config = this.config
    if (!config) throw new MazedError('Percept is not configured', 503)
    const perceptId = 'percept-1-' + randomBytes(4).toString('hex')
    const present = new Set<string>()
    const joinedGate = gate()
    const readyGate = gate()
    const lines: { role: string; text: string }[] = []
    let quiet: NodeJS.Timeout | undefined
    let finish: (value: string | null) => void = () => {}
    let finished = false
    const speech = new Promise<string | null>((resolve) => {
      finish = (value) => {
        if (finished) return
        finished = true
        if (quiet) clearTimeout(quiet)
        resolve(value)
      }
    })
    const words = () => callerWords(lines)
    let room: JoinedRoom | undefined
    let greeted = false
    const greet = () => {
      if (greeted || !readyGate.settled) return
      greeted = true
      void room
        ?.sendControl(perceptId, {
          type: 'generate_reply',
          request_id: 'reply_' + randomBytes(4).toString('hex')
        })
        .catch((error: Error) => console.error('Percept greeting failed', error.message))
    }
    try {
      const workerToken = await accessToken({
        apiKey: config.apiKey,
        apiSecret: config.secret,
        identity: workerIdentity,
        room: name,
        name: 'Fracta'
      })
      room = await (this.options.openRoom ?? openLiveKitRoom)({
        url: config.url,
        token: workerToken,
        handlers: {
          onJoin: (identity) => {
            present.add(identity)
            if (identity === perceptId) joinedGate.resolve()
            if (identity === ownerIdentity) greet()
          },
          onLeave: (identity) => {
            present.delete(identity)
            if (identity === perceptId || identity === ownerIdentity) finish(words())
          },
          onEvent: (identity, event) => {
            if (
              (identity === perceptId || identity === ownerIdentity) &&
              event.type === 'user_transcript' &&
              event.final === true &&
              typeof event.text === 'string' &&
              event.text.trim() &&
              lines.at(-1)?.text !== event.text.trim()
            ) {
              lines.push({ role: 'end_user', text: event.text.trim() })
              if (quiet) clearTimeout(quiet)
              quiet = setTimeout(() => finish(words()), this.options.quietMs ?? 8000)
            }
            if (identity !== perceptId) return
            if (event.type === 'ready') readyGate.resolve()
            if (event.type === 'closed') finish(words())
            if (event.type === 'user_speech_started' && quiet) {
              clearTimeout(quiet)
              quiet = undefined
            }
          }
        }
      })
      const perceptToken = await accessToken({
        apiKey: config.apiKey,
        apiSecret: config.secret,
        identity: perceptId,
        room: name,
        name: 'Percept-1',
        kind: 'agent',
        attributes: { 'lk.publish_on_behalf': room.localIdentity }
      })
      const ownerToken = await accessToken({
        apiKey: config.apiKey,
        apiSecret: config.secret,
        identity: ownerIdentity,
        room: name,
        name: 'Owner'
      })
      const sessionId = await this.startSession(config, perceptToken, room.localIdentity)
      onCall(sessionId, meetUrl(config.url, ownerToken))
      await this.within(joinedGate.promise, 30_000, 'Percept-1 did not join the room in time')
      await room.sendControl(perceptId, {
        type: 'config',
        mode: 'standalone',
        voice: 'derek',
        instructions: statusBrief(run),
        tools: [],
        chat: [],
        greet: false,
        participant_identity: ownerIdentity,
        keyterms: ['Fracta']
      })
      await this.within(readyGate.promise, 30_000, 'Percept-1 did not get ready in time')
      if (present.has(ownerIdentity)) greet()
      return await speech
    } finally {
      if (quiet) clearTimeout(quiet)
      if (room) {
        await room.sendControl(perceptId, { type: 'close' }).catch(() => undefined)
        await room.close().catch(() => undefined)
      }
    }
  }
  private within(promise: Promise<void>, ms: number, message: string) {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new MazedError(message, 504)), ms)
      promise.then(
        () => {
          clearTimeout(timer)
          resolve()
        },
        (error: unknown) => {
          clearTimeout(timer)
          reject(error)
        }
      )
    })
  }
  private async startSession(config: Config, token: string, worker: string) {
    const body: Record<string, string> = {
      livekit_url: config.url,
      token,
      worker_identity: worker,
      mode: 'standalone'
    }
    if (config.agent) body.agent = config.agent
    const res = await (this.options.fetch ?? fetch)(config.base + '/v1/sessions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + config.key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000)
    })
    const text = await res.text()
    let payload: { session_id?: string; message?: string; error?: string } = {}
    try {
      payload = text ? (JSON.parse(text) as typeof payload) : {}
    } catch {
      payload = {}
    }
    if (!res.ok || !payload.session_id)
      throw new MazedError(payload.message || payload.error || 'could not start Percept-1', res.status)
    return payload.session_id
  }
}
