import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { OpenRoom } from '../src/livekit.ts'
import { callerWords, loadEnv, Mazed, statusBrief, suggest } from '../src/mazed.ts'
import { newRun } from '../src/state.ts'

test('suggestions name the next step and ignore the agent side of a transcript', () => {
  assert.match(suggest('Supply flight.csv'), /missing source/)
  assert.match(suggest('Display expects milliseconds'), /Seconds/)
  assert.equal(
    callerWords([
      { role: 'agent', text: 'I suggest seconds' },
      { role: 'end_user', text: '  Use seconds  ' },
      { role: 'tool', text: 'ignored' }
    ]),
    'Use seconds'
  )
  assert.equal(callerWords([{ role: 'agent', text: 'hello' }]), null)
})

test('loadEnv fills missing names and leaves existing ones', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fracta-env-'))
  const file = join(dir, '.env')
  await writeFile(file, 'MAZED_FROM_FILE=from-file\nMAZED_API_KEY=should-not-win\n# comment\n')
  const previous = process.env.MAZED_API_KEY
  const marker = 'mazed-test-' + randomUUID()
  process.env.MAZED_API_KEY = marker
  delete process.env.MAZED_FROM_FILE
  await loadEnv(file)
  assert.equal(process.env.MAZED_FROM_FILE, 'from-file')
  assert.equal(process.env.MAZED_API_KEY, marker)
  delete process.env.MAZED_FROM_FILE
  if (previous === undefined) delete process.env.MAZED_API_KEY
  else process.env.MAZED_API_KEY = previous
})

test('an incident opens a Percept session and keeps only the caller’s words', async () => {
  let handlers: Parameters<OpenRoom>[0]['handlers'] | undefined
  const openRoom: OpenRoom = async (args) => {
    handlers = args.handlers
    return {
      localIdentity: 'fracta',
      async sendControl(to, message) {
        const msg = message as { type?: string; mode?: string; instructions?: string }
        if (msg.type === 'generate_reply' || msg.type === 'close') return
        assert.equal(msg.type, 'config')
        assert.equal(msg.mode, 'standalone')
        assert.match(String(msg.instructions), /Open problem: Correction limit/)
        handlers?.onEvent(to, { type: 'ready' })
        handlers?.onJoin('owner')
        handlers?.onEvent(to, { type: 'user_transcript', text: 'partial', final: false })
        handlers?.onEvent(to, { type: 'user_transcript', text: 'Use seconds', final: true })
        handlers?.onEvent(to, { type: 'closed' })
      },
      async close() {}
    }
  }
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {}
    assert.equal(url, 'https://percept.mazed.ai/v1/sessions')
    assert.equal(init?.method, 'POST')
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer mzd_test')
    assert.equal(body.mode, 'standalone')
    assert.equal(body.worker_identity, 'fracta')
    assert.equal(body.livekit_url, 'wss://fracta.livekit.cloud')
    const claims = JSON.parse(Buffer.from(body.token.split('.')[1], 'base64url').toString()) as {
      sub: string
      kind: string
      attributes: Record<string, string>
      video: { room: string; roomJoin: boolean; canPublishData: boolean }
    }
    assert.equal(claims.kind, 'agent')
    assert.equal(claims.attributes['lk.publish_on_behalf'], 'fracta')
    assert.equal(claims.video.roomJoin, true)
    assert.equal(claims.video.canPublishData, true)
    assert.match(claims.video.room, /^fracta-/)
    assert.match(claims.sub, /^percept-1-/)
    handlers?.onJoin(claims.sub)
    return new Response(JSON.stringify({ session_id: 'ps_123', model: 'percept-1' }), {
      status: 201,
      headers: { 'content-type': 'application/json' }
    })
  }
  const mazed = new Mazed(
    {
      MAZED_API_KEY: 'mzd_test',
      LIVEKIT_URL: 'wss://fracta.livekit.cloud',
      LIVEKIT_API_KEY: 'APItest',
      LIVEKIT_API_SECRET: 'secret'
    },
    { fetch: fetchImpl, openRoom }
  )
  assert.equal(new Mazed({ MAZED_API_KEY: 'mzd_test' }).configured, false)
  assert.equal(
    new Mazed({
      MAZED_API_KEY: 'mzd_test',
      LIVEKIT_URL: 'wss://localhost:7880',
      LIVEKIT_API_KEY: 'APItest',
      LIVEKIT_API_SECRET: 'secret'
    }).configured,
    false
  )
  const run = newRun('owner', { goal: 'Write a note' }, 1)
  run.status = 'paused'
  run.reason = 'Correction limit for root'
  run.consultation = {
    problem: run.reason,
    suggestion: suggest(run.reason),
    pending: true
  }
  assert.match(statusBrief(run), /Suggested resolution/)
  const spoken = await mazed.discuss(run, (id, joinUrl) => {
    assert.equal(id, 'ps_123')
    assert.match(joinUrl ?? '', /^https:\/\/meet\.livekit\.io\/custom\?/)
  })
  assert.equal(spoken, 'Use seconds')
})
