import { betterAuth } from 'better-auth'
import { prismaAdapter } from 'better-auth/adapters/prisma'
import { database } from './database.ts'
import { replay } from './run-store.ts'
import { bodyLimit } from 'hono/body-limit'
import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { Hono, type Handler } from 'hono'
import { getRequestListener, type HttpBindings } from '@hono/node-server'
import agent from '../agent/bot/agent.ts'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { serve, loadProject, resolveApiKeySync } from '@grok/agent-sdk'

type Environment = { Bindings: HttpBindings; Variables: { owner: string; nonce: string } }
const assets = new Map([
  ['js', 'text/javascript'],
  ['css', 'text/css'],
  ['woff2', 'font/woff2']
])
function secret() {
  return randomBytes(32).toString('hex')
}

// Behind a reverse proxy, PUBLIC_ORIGIN is the address browsers use, e.g. https://fracta.example.com.
// Requests must then carry that host and origin. Without it, the server stays loopback-only.
function publicOrigin() {
  const value = process.env.PUBLIC_ORIGIN
  if (!value) return undefined
  const url = new URL(value)
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw Error('PUBLIC_ORIGIN must be an http(s) URL')
  return url.origin
}

// CLIENT_IP_HEADER names a header set by a trusted proxy (e.g. cf-connecting-ip) so that
// sign-in rate limits apply per visitor instead of per proxy. Unset, the socket address is used.
function clientIp(incoming: HttpBindings['incoming']) {
  const name = process.env.CLIENT_IP_HEADER?.toLowerCase()
  const value = name ? incoming.headers[name] : undefined
  const first = (Array.isArray(value) ? value[0] : value)?.split(',')[0]?.trim()
  return first || incoming.socket.remoteAddress!
}

export async function host(
  live = false,
  port = 3000,
  stateRoot = join(homedir(), '.fracta', live ? 'live' : 'app')
) {
  await mkdir(stateRoot, { recursive: true, mode: 0o700 })
  const project = await loadProject('./agent', { strict: true })
  const info = project.info
  if (
    agent.local?.sandbox !== true ||
    agent.tools?.join(',') !== 'read,edit,ls,webSearch,webFetch' ||
    agent.local.workspaceDir
  )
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
  execFileSync('./node_modules/.bin/prisma', ['migrate', 'deploy'], { stdio: 'pipe' })
  const db = database()
  const secretPath = join(stateRoot, 'auth.secret')
  await writeFile(secretPath, secret(), { mode: 0o600, flag: 'wx' }).catch((error) => {
    if (error.code !== 'EEXIST') throw error
  })
  const signingKey = await readFile(secretPath, 'utf8')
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
  const privateHeaders = { authorization: 'Bearer ' + token, 'x-fracta-mode': live ? 'live' : 'api' }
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
  function createAuth() {
    return betterAuth({
      appName: 'Fracta',
      baseURL: origin,
      secret: signingKey,
      database: prismaAdapter(db, { provider: 'postgresql' }),
      emailAndPassword: { enabled: true, minPasswordLength: 8 },
      advanced: {
        ipAddress: { ipAddressHeaders: ['x-real-ip'] },
        defaultCookieAttributes: { sameSite: 'strict', httpOnly: true }
      },
      rateLimit: {
        enabled: true,
        window: 60,
        max: 100,
        customRules: { '/sign-in/email': { window: 60, max: 10 }, '/sign-up/email': { window: 60, max: 6 } }
      }
    })
  }
  const app = new Hono<Environment>()
  app.notFound((c) => c.json({ error: 'Unknown route' }, 404))
  app.onError((_error, c) => c.json({ error: 'Channel unavailable' }, 502))
  app.use('*', async (c, next) => {
    const { method, headers, url } = c.env.incoming
    if (headers.host !== new URL(origin).host || (headers.origin && headers.origin !== origin))
      return c.json({ error: 'Invalid origin' }, 403)
    if (method === 'HEAD' || (url !== c.req.path && !url?.startsWith('/?'))) return c.notFound()
    const nonce = secret()
    c.set('nonce', nonce)
    await next()
    c.header('cache-control', 'no-store')
    c.header('x-content-type-options', 'nosniff')
    c.header(
      'content-security-policy',
      `default-src 'none'; style-src 'self' 'nonce-${nonce}'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-src 'none'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'`
    )
  })
  app.get('/', async (c) => {
    const html = await readFile('dist/index.html', 'utf8')
    return c.html(html.replaceAll('FRACTA_CSP_NONCE', c.get('nonce')))
  })
  app.get('/assets/:file', async (c) => {
    const match = /^\/assets\/[a-zA-Z0-9_-]+\.(js|css|woff2)$/.exec(c.req.path)
    if (!match) return c.notFound()
    const data = await readFile('dist' + c.req.path).catch(() => null)
    if (!data) return c.notFound()
    c.header('content-type', assets.get(match[1]))
    return c.body(data)
  })
  app.use('/api/auth/*', async (c, next) => {
    c.req.raw.headers.set('x-real-ip', clientIp(c.env.incoming))
    await next()
  })
  app.use(
    '/api/auth/*',
    bodyLimit({ maxSize: 16384, onError: (c) => c.json({ error: 'Request too large' }, 413) })
  )
  app.on(
    ['GET', 'POST'],
    ['/api/auth/get-session', '/api/auth/sign-up/email', '/api/auth/sign-in/email', '/api/auth/sign-out'],
    async (c) => {
      if (c.req.path === '/api/auth/sign-out' && c.req.method === 'POST') {
        const session = await auth.api.getSession({ headers: c.req.raw.headers })
        const response = await auth.handler(c.req.raw)
        if (session && response.ok)
          await fetch(sdk.url + '/v1/channels/fracta/connection', {
            method: 'DELETE',
            headers: { ...privateHeaders, 'x-fracta-owner': session.user.id }
          })
        return response
      }
      return auth.handler(c.req.raw)
    }
  )
  app.use('*', async (c, next) => {
    if (!['/mode', '/connection', '/runs'].includes(c.req.path) && !c.req.path.startsWith('/runs/'))
      return c.notFound()
    const session = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json({ error: 'Sign in to continue' }, 401)
    c.set('owner', session.user.id)
    await next()
  })
  const proxy: Handler<Environment> = async (c) => {
    const { method, path } = c.req
    const headers: Record<string, string> = { ...privateHeaders, 'x-fracta-owner': c.get('owner') }
    const cursor = c.req.header('last-event-id')
    if (cursor) headers['last-event-id'] = cursor
    let body: string | undefined
    if (method === 'POST') {
      if (c.req.header('content-type')?.split(';')[0] !== 'application/json')
        return c.json({ error: 'Expected JSON' }, 415)
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of c.env.incoming) {
        size += chunk.length
        if (size > (path === '/connection' ? 2048 : 256 * 1024))
          return c.json({ error: 'Request too large' }, 413)
        chunks.push(chunk)
      }
      body = Buffer.concat(chunks).toString()
      headers['content-type'] = 'application/json'
    }
    const response = await fetch(sdk.url + '/v1/channels/fracta' + path, {
      method,
      body,
      headers,
      signal: path.endsWith('/events') ? undefined : c.req.raw.signal,
      redirect: 'error'
    })
    if (response.status === 400 || response.status >= 500) {
      await response.body?.cancel()
      return Response.json(
        { error: response.status === 400 ? 'Check the goal, data format and limits' : 'Channel unavailable' },
        { status: response.status }
      )
    }
    const output = new Headers()
    for (const name of ['content-type', 'content-disposition']) {
      const value = response.headers.get(name)
      if (value) output.set(name, value)
    }
    return new Response(response.body, { status: response.status, headers: output })
  }
  const run = '/runs/:id{[0-9a-f-]{36}}'
  app.get('/mode', proxy)
  app.on(['POST', 'DELETE'], '/connection', proxy)
  app.on(['GET', 'POST'], '/runs', proxy)
  app.get(run, proxy)
  app.get(run + '/replay', async (c) => {
    const frames = await replay(db, c.get('owner'), c.req.param('id')!)
    return frames ? c.json(frames) : c.json({ error: 'Run unavailable' }, 404)
  })
  app.get(run + '/events', proxy)
  app.get(run + '/artifacts/:key{[a-z0-9.-]+}', proxy)
  app.post(run + '/:action{cancel|resume}', proxy)
  const ui = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }))
  ui.listen(port, process.env.HOST || '127.0.0.1')
  await once(ui, 'listening')
  const address = ui.address()
  if (!address || typeof address === 'string') throw Error('Missing UI address')
  origin = publicOrigin() ?? 'http://127.0.0.1:' + address.port
  const auth = createAuth()
  return {
    origin,
    listen:
      'http://' +
      (address.family === 'IPv6' ? '[' + address.address + ']' : address.address) +
      ':' +
      address.port,
    close: async () => {
      ui.close()
      ui.closeAllConnections()
      await sdk.close()
      await db.$disconnect()
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await host(process.argv.includes('--live'), Number(process.env.PORT ?? 3000))
  console.log('Fracta ' + app.origin)
  if (app.listen !== app.origin) console.log('Listening ' + app.listen)
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await app.close()
      process.exit()
    })
}
