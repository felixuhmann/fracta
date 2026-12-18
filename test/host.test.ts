import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

async function launch(root: string) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: { ...process.env, HOME: root, PORT: '0' },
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

test('the loopback proxy isolates owners, replays SSE and restores a checked artifact after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fracta-host-'))
  let server = await launch(root)
  try {
    const start = await fetch(server.origin + '/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ goal: 'maximum', numbers: [4, 23, 5] })
    })
    assert.equal(start.status, 200)
    const cookie = start.headers.get('set-cookie')!.split(';')[0]
    const path = '/runs/' + (await start.json()).id
    const get = (suffix = '', headers = {}) =>
      fetch(server.origin + path + suffix, {
        headers: { cookie, ...headers },
        signal: AbortSignal.timeout(5000)
      })
    assert.equal((await fetch(server.origin + path)).status, 404)
    assert.equal((await fetch(server.origin + '/v1/sessions')).status, 404)
    assert.equal((await get('', { origin: 'https://other.invalid' })).status, 403)
    const stream = await get('/events', { 'last-event-id': '2' })
    assert.match(stream.headers.get('content-type')!, /text\/event-stream/)
    const events = await stream.text()
    const ids = [...events.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]))
    assert.equal(ids[0], 3)
    const done = await (await get()).json()
    assert.equal(done.status, 'completed')
    assert.deepEqual(
      ids,
      done.events.slice(2).map((e: { id: number }) => e.id)
    )
    assert.equal(await (await get('/events', { 'last-event-id': String(done.revision) })).text(), '')
    const file = '/artifacts/' + done.nodes[0].outputs[0].key
    assert.equal((await fetch(server.origin + path + file)).status, 404)
    const download = await get(file)
    assert.match(download.headers.get('content-disposition')!, /attachment/)
    assert.equal(await download.text(), '{"maximum":23}')
    await server.close()
    server = await launch(root)
    assert.equal(await (await get(file)).text(), '{"maximum":23}')
    assert.deepEqual(await (await get()).json(), done)
  } finally {
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('the Hono gateway limits public routes, payloads and browser permissions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fracta-gateway-'))
  const server = await launch(root)
  try {
    const request = (path: string, init?: RequestInit) => fetch(server.origin + path, init)
    for (const path of [
      '/v1/tools',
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
    assert.match(mode.headers.get('set-cookie')!, /SameSite=Strict; HttpOnly/)
    assert.doesNotMatch(mode.headers.get('content-security-policy')!, /unsafe-inline/)
    assert.equal((await request('/connection', { method: 'POST', body: '{}' })).status, 415)
    for (const [path, size] of [
      ['/connection', 2048],
      ['/runs', 256 * 1024]
    ] as const) {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(size))
          controller.enqueue(new Uint8Array([0]))
          controller.close()
        }
      })
      const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' }
      assert.equal((await request(path, init)).status, 413)
    }
  } finally {
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})
