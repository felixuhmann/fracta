import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { request } from 'node:http'
import { testDatabase } from '../scripts/test-database.ts'

const PUBLIC = 'https://fracta.example'

function send(listen: string, path: string, headers: Record<string, string>, body?: string) {
  const url = new URL(path, listen)
  return new Promise<{ status: number; cookie: string }>((resolve, reject) => {
    const req = request(
      { host: url.hostname, port: url.port, path: url.pathname, method: body ? 'POST' : 'GET', headers },
      (res) => {
        res.resume()
        res.on('end', () =>
          resolve({ status: res.statusCode!, cookie: String(res.headers['set-cookie'] ?? '') })
        )
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

test('behind a proxy, only the public host and origin are accepted', async (t) => {
  const db = await testDatabase()
  const root = await mkdtemp(join(tmpdir(), 'fracta-proxy-'))
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--import', './test/support/mock-xai.ts', 'src/server.ts'],
    {
      env: { ...process.env, HOME: root, PORT: '0', DATABASE_URL: db.url, PUBLIC_ORIGIN: PUBLIC + '/' },
      stdio: ['ignore', 'pipe', 'inherit']
    }
  )
  t.after(async () => {
    if (child.exitCode == null && !child.signalCode) {
      const closed = once(child, 'exit')
      child.kill()
      await closed
    }
    await rm(root, { recursive: true, force: true })
    await db.close()
  })
  const lines: string[] = []
  for await (const line of createInterface({ input: child.stdout })) {
    lines.push(line)
    if (line.startsWith('Listening ')) break
  }
  assert.equal(lines[0], 'Fracta ' + PUBLIC)
  const listen = lines.at(-1)!.slice('Listening '.length)
  assert.match(listen, /^http:\/\/127\.0\.0\.1:\d+$/, 'HOST unset keeps the server on loopback')

  assert.equal((await send(listen, '/api/auth/get-session', { host: 'fracta.example' })).status, 200)
  assert.equal((await send(listen, '/api/auth/get-session', { host: new URL(listen).host })).status, 403)
  assert.equal((await send(listen, '/api/auth/get-session', { host: 'evil.example' })).status, 403)

  const body = JSON.stringify({ name: 'proxy', email: 'proxy@example.com', password: 'proxy-test-password' })
  const json = { 'content-type': 'application/json', host: 'fracta.example' }
  const foreign = await send(listen, '/api/auth/sign-up/email', { ...json, origin: 'http://127.0.0.1' }, body)
  assert.equal(foreign.status, 403)
  const signUp = await send(listen, '/api/auth/sign-up/email', { ...json, origin: PUBLIC }, body)
  assert.equal(signUp.status, 200)
  assert.match(signUp.cookie, /Secure/i, 'an https origin issues secure cookies')
  assert.match(signUp.cookie, /HttpOnly/i)
})
