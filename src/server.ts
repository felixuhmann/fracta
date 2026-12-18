import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import agent from '../agent/bot/agent.ts'
import { styleHash } from './delivery.ts'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { serve, loadProject, resolveApiKeySync } from '@grok/agent-sdk'
import { loadEnv } from './mazed.ts'

const staticFiles = new Map([
  ['/', 'text/html'],
  ['/style.css', 'text/css'],
  ['/app.js', 'text/javascript']
])
const endpoints = {
  GET: /^\/runs\/[0-9a-f-]{36}(?:\/events|\/artifacts\/[a-z0-9.-]+)?$/,
  POST: /^\/runs(?:\/[0-9a-f-]{36}\/(?:cancel|resume|voice))?$/
}
function secret() {
  return randomBytes(32).toString('hex')
}

export async function host(
  live = false,
  port = 3000,
  stateRoot = join(homedir(), '.fracta', live ? 'live' : 'demo')
) {
  await loadEnv()
  await mkdir(stateRoot, { recursive: true, mode: 0o700 })
  const project = await loadProject('./agent', { strict: true })
  const info = project.info
  if (agent.local?.sandbox !== true || agent.tools?.join(',') !== 'read,edit,ls' || agent.local.workspaceDir)
    throw Error('Expected isolated session file tools')
  if (
    [info.connections, info.skills, info.subagents, info.tools, info.hooks, info.extensions].some(
      (list) => list.length
    )
  )
    throw Error('Unexpected agent capabilities')
  if (live) {
    for (const command of ['validate', 'info'])
      execFileSync('./node_modules/.bin/agent-sdk', [
        command,
        '--dir',
        'agent',
        ...(command === 'info' ? ['--json'] : [])
      ])
    if (!resolveApiKeySync()) throw Error('Sign in with npx agent-sdk login before starting live mode')
  }
  const token = secret()
  const sdk = await serve(project, {
    authToken: token,
    host: '127.0.0.1',
    port: 0,
    stateRoot,
    mode: 'single',
    docs: false,
    playground: false,
    reminders: false,
    schedules: false
  })
  const privateHeaders = { authorization: 'Bearer ' + token, 'x-fracta-mode': live ? 'live' : 'fixture' }
  const listing = await fetch(sdk.url + '/v1/tools', { headers: privateHeaders })
  if (!listing.ok || (await listing.json()).tools?.length !== 0) {
    await sdk.close()
    throw Error('Unexpected server or advertised MCP tools')
  }
  const boot = await fetch(sdk.url + '/v1/channels/fracta/initialize', {
    headers: { ...privateHeaders, 'x-fracta-owner': secret() }
  })
  if (!boot.ok) {
    await sdk.close()
    throw Error('Cannot recover Fracta state')
  }
  let origin = ''
  const ui = createServer(async (req, res) => {
    const fail = (code: number, error: string) => {
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify({ error }))
    }
    try {
      const path = req.url!.startsWith('/?') ? '/' : req.url!
      const method = req.method!
      if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin))
        return fail(403, 'Invalid origin')
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader(
        'content-security-policy',
        `default-src 'none'; style-src 'self' 'sha256-${styleHash}'; script-src 'self'; connect-src 'self'; frame-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'`
      )
      let owner = req.headers.cookie?.match(/(?:^|; *)fracta=([0-9a-f]{64})(?:;|$)/)?.[1]
      if (!owner) {
        owner = secret()
        res.setHeader(
          'set-cookie',
          'fracta=' + owner + '; Path=/; SameSite=Strict; HttpOnly; Max-Age=2592000'
        )
      }
      if (method === 'GET' && staticFiles.has(path)) {
        const content = await readFile('public' + (path === '/' ? '/index.html' : path))
        res.writeHead(200, { 'content-type': staticFiles.get(path) + '; charset=utf-8' }).end(content)
        return
      }
      const settings =
        (path === '/mode' && method === 'GET') ||
        (path === '/connection' && ['POST', 'DELETE'].includes(method))
      if (!settings && ((method !== 'GET' && method !== 'POST') || !endpoints[method].test(path)))
        return fail(404, 'Unknown route')
      const headers: Record<string, string> = {
        ...privateHeaders,
        'x-fracta-owner': createHash('sha256').update(owner).digest('hex')
      }
      const cursor = req.headers['last-event-id']
      if (typeof cursor === 'string') headers['last-event-id'] = cursor
      let body: string | undefined
      if (method === 'POST') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json')
          return fail(415, 'Expected JSON')
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > (path === '/connection' ? 2048 : 256 * 1024)) return fail(413, 'Request too large')
          chunks.push(chunk)
        }
        body = Buffer.concat(chunks).toString()
        headers['content-type'] = 'application/json'
      }
      const controller = new AbortController()
      res.on('close', () => controller.abort())
      const response = await fetch(sdk.url + '/v1/channels/fracta' + path, {
        method,
        body,
        headers,
        signal: controller.signal,
        redirect: 'error'
      })
      if (!response.ok && (response.status === 400 || response.status >= 500)) {
        await response.body?.cancel()
        return fail(
          response.status,
          response.status === 400 ? 'Check the goal, data format and limits' : 'Channel unavailable'
        )
      }
      for (const name of ['content-type', 'content-disposition']) {
        const value = response.headers.get(name)
        if (value) res.setHeader(name, value)
      }
      res.writeHead(response.status)
      if (!response.body) {
        res.end()
        return
      }
      await pipeline(response.body, res)
    } catch {
      if (!res.destroyed && !res.headersSent) fail(502, 'Channel unavailable')
    }
  })
  ui.listen(port, '127.0.0.1')
  await once(ui, 'listening')
  const address = ui.address()
  if (!address || typeof address === 'string') throw Error('Missing UI address')
  origin = 'http://127.0.0.1:' + address.port
  return {
    origin,
    close: async () => {
      ui.close()
      ui.closeAllConnections()
      await sdk.close()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await host(process.argv.includes('--live'), Number(process.env.PORT ?? 3000))
  console.log('Fracta ' + app.origin)
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await app.close()
      process.exit()
    })
}
