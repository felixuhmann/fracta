import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { testDatabase } from '../scripts/test-database.ts'

async function launch(root: string, databaseUrl: string, env: NodeJS.ProcessEnv = {}) {
  const args = ['--import', 'tsx', '--import', './test/support/mock-xai.ts', 'src/server.ts']
  const child = spawn(process.execPath, args, {
    env: { ...process.env, XAI_API_KEY: '', HOME: root, PORT: '0', DATABASE_URL: databaseUrl, ...env },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const lines = createInterface({ input: child.stdout })
  for await (const line of lines) {
    if (line.startsWith('Fracta http://'))
      return {
        origin: line.slice(7),
        async close() {
          if (child.exitCode != null || child.signalCode) return
          const closed = once(child, 'exit')
          child.kill()
          await closed
        }
      }
  }
  throw Error('Server failed to start')
}

function post(value: unknown) {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }
}

async function json(response: Promise<Response>) {
  const result = await response
  assert.equal(result.status, 200, result.url)
  return result.json()
}

async function host(t: TestContext, env?: NodeJS.ProcessEnv) {
  const db = await testDatabase()
  const root = await mkdtemp(join(tmpdir(), 'fracta-host-'))
  let server: Awaited<ReturnType<typeof launch>>
  t.after(async () => {
    try {
      await server?.close()
      if (root) await rm(root, { recursive: true, force: true })
    } finally {
      await db.close()
    }
  })
  server = await launch(root, db.url, env)
  const request = (path: string, init?: RequestInit) =>
    fetch(server.origin + path, { signal: AbortSignal.timeout(10000), ...init })
  return {
    request,
    databaseUrl: db.url,
    async restart() {
      await server.close()
      server = await launch(root, db.url)
    },
    async account(name: string, action: 'sign-up' | 'sign-in' = 'sign-up') {
      const auth = await request('/api/auth/' + action + '/email', {
        ...post({ name, email: name + '@example.com', password: 'host-test-password' }),
        headers: { origin: server.origin, 'content-type': 'application/json' }
      })
      assert.equal(auth.status, 200, action)
      const session = auth.headers.get('set-cookie')!
      assert.match(session, /HttpOnly/i)
      assert.match(session, /SameSite=Strict/i)
      const cookie = session.split(';')[0]
      return (path: string, init?: RequestInit) =>
        request(path, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), cookie } })
    }
  }
}

test('XAI_API_KEY connects every account that has no key of its own', async (t) => {
  const app = await host(t, { XAI_API_KEY: 'xai-host-test-key' })
  const owner = await app.account('owner')
  const mode = await json(owner('/mode'))
  assert.deepEqual(mode, {
    live: false,
    connected: true,
    shared: true,
    models: ['grok-test'],
    model: 'grok-test'
  })
  const { id } = await json(
    owner('/runs', post({ goal: 'Write one sentence about Vienna.', model: 'grok-test' }))
  )
  assert.ok(id)
  assert.equal((await json(owner('/connection', { method: 'DELETE' }))).shared, true)
})

test('accounts isolate run history, SSE, replay and downloads across a restart', async (t) => {
  const app = await host(t)
  const owner = await app.account('owner')
  const other = await app.account('other')
  const key = 'xai-host-test-key'
  const goal = 'Write one sentence about Vienna.'
  const answer = '# Vienna\n\nThe Danube flows through Vienna.'
  const connection = await json(owner('/connection', post({ key })))
  assert.equal(connection.model, 'grok-test')
  assert.equal((await json(other('/mode'))).connected, false)
  const start = await json(owner('/runs', post({ goal, model: 'grok-test' })))
  const { id } = start
  const path = '/runs/' + id
  assert.equal((await owner(path, { headers: { origin: 'https://other.invalid' } })).status, 403)
  const stream = await owner(path + '/events', { headers: { 'last-event-id': '2' } })
  assert.match(stream.headers.get('content-type')!, /text\/event-stream/)
  const events = await stream.text()
  const ids = [...events.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]))
  assert.equal(ids[0], 3)
  const done = await json(owner(path))
  assert.equal(done.status, 'completed')
  assert.equal(done.tokens, 126)
  assert.deepEqual(
    ids,
    done.events.slice(2).map((e: { id: number }) => e.id)
  )
  assert.deepEqual(
    [...events.matchAll(/^data: (.+)$/gm)].map((m) => JSON.parse(m[1])),
    done.events.slice(2)
  )
  const tail = await owner(path + '/events', { headers: { 'last-event-id': String(done.revision) } })
  assert.equal(await tail.text(), '')

  const file = path + '/artifacts/' + done.nodes[0].outputs[0].key
  const download = await owner(file)
  assert.match(download.headers.get('content-disposition')!, /attachment/)
  assert.equal(await download.text(), answer)
  const replay = await json(owner(path + '/replay'))
  assert.equal(replay[0].snapshot.status, 'running')
  let previous = 0
  for (const { snapshot, time } of replay) {
    assert.equal(snapshot.id, id)
    assert.ok(snapshot.revision > previous)
    assert.equal(time, done.events[snapshot.revision - 1].time)
    previous = snapshot.revision
  }
  const { events: history, ...last } = done
  assert.deepEqual(replay.at(-1).snapshot, last)
  const list = [{ id, goal, status: 'completed', revision: done.revision, updatedAt: history.at(-1).time }]
  assert.deepEqual(await json(owner('/runs')), list)
  assert.deepEqual(await json(other('/runs')), [])
  for (const route of [path, path + '/events', path + '/replay', file]) {
    assert.equal((await app.request(route)).status, 401, route)
    assert.equal((await other(route)).status, 404, route)
  }
  assert.doesNotMatch(
    JSON.stringify([connection, start, done, replay, events, list]),
    /private-completion-|private-deliberation|Danube|replySchema|xai-host-test-key/
  )

  const schema = new URL(app.databaseUrl).searchParams.get('schema')!
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: app.databaseUrl }, { schema })
  })
  try {
    const run = await prisma.run.findUniqueOrThrow({
      where: { id },
      include: { attempts: true, frames: true }
    })
    assert.ok(!JSON.stringify(run).includes(key))
    assert.deepEqual(run.attempts.map((a) => a.role).sort(), ['grader', 'reviewer', 'worker'])
    for (const attempt of run.attempts) {
      assert.ok(JSON.stringify(attempt.request).includes(goal))
      assert.ok(JSON.stringify(attempt.response).includes('private-completion-' + attempt.role))
    }
  } finally {
    await prisma.$disconnect()
  }

  await app.restart()
  const restored = await app.account('owner', 'sign-in')
  const stranger = await app.account('other', 'sign-in')
  assert.equal((await json(restored('/mode'))).connected, false)
  assert.deepEqual(await json(restored('/runs')), list)
  assert.deepEqual(await json(stranger('/runs')), [])
  assert.deepEqual(await json(restored(path)), done)
  assert.deepEqual(await json(restored(path + '/replay')), replay)
  assert.equal(await (await restored(file)).text(), answer)
})

test('the Hono gateway limits public routes, payloads and browser permissions', async (t) => {
  const app = await host(t)
  for (const path of ['/mode', '/runs']) assert.equal((await app.request(path)).status, 401, path)
  for (const path of ['/connection', '/runs'])
    assert.equal((await app.request(path, post({}))).status, 401, path)
  const request = await app.account('gateway')
  for (const path of [
    '/v1/tools',
    '/v1/sessions',
    '/initialize',
    '/mode?other',
    '/src/server.ts',
    '/assets/config.json',
    '/assets/missing.js',
    '/runs/invalid'
  ]) {
    assert.equal((await request(path)).status, 404, path)
  }
  assert.equal((await request('/mode', { method: 'HEAD' })).status, 404)
  const mode = await request('/mode')
  assert.equal(mode.status, 200)
  assert.equal(mode.headers.get('cache-control'), 'no-store')
  assert.equal(mode.headers.get('x-content-type-options'), 'nosniff')
  assert.doesNotMatch(mode.headers.get('content-security-policy')!, /unsafe-inline/)
  assert.equal((await request('/connection', { method: 'POST', body: '{}' })).status, 415)
  for (const [path, size] of [
    ['/connection', 2048],
    ['/runs', 256 * 1024],
    ['/api/auth/sign-in/email', 16384]
  ] as const) {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(size))
        controller.enqueue(new Uint8Array([0]))
        controller.close()
      }
    })
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' }
    assert.equal((await request(path, init)).status, 413, path)
  }
})
