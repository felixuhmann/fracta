import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { Hono, type Handler } from 'hono'
import { getRequestListener, type HttpBindings } from '@hono/node-server'
import agent from '../agent/bot/agent.ts'
import { styleHash } from './delivery.ts'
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

export async function host(
  live = false,
  port = 3000,
  stateRoot = join(homedir(), '.fracta', live ? 'live' : 'demo')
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
  const app = new Hono<Environment>()
  app.notFound((c) => c.json({ error: 'Unknown route' }, 404))
  app.onError((_error, c) => c.json({ error: 'Channel unavailable' }, 502))
  app.use('*', async (c, next) => {
    const { method, headers, url } = c.env.incoming
    if ('http://' + headers.host !== origin || (headers.origin && headers.origin !== origin))
      return c.json({ error: 'Invalid origin' }, 403)
    if (method === 'HEAD' || (url !== c.req.path && !url?.startsWith('/?'))) return c.notFound()
    const nonce = secret()
    c.set('nonce', nonce)
    const cookie = headers.cookie?.match(/(?:^|; *)fracta=([0-9a-f]{64})(?:;|$)/)?.[1]
    const owner = cookie ?? secret()
    c.set('owner', createHash('sha256').update(owner).digest('hex'))
    await next()
    c.header('cache-control', 'no-store')
    c.header('x-content-type-options', 'nosniff')
    c.header(
      'content-security-policy',
      `default-src 'none'; style-src 'self' 'sha256-${styleHash}' 'nonce-${nonce}'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'`
    )
    if (!cookie)
      c.header('set-cookie', 'fracta=' + owner + '; Path=/; SameSite=Strict; HttpOnly; Max-Age=2592000')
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
  app.post('/runs', proxy)
  app.get(run, proxy)
  app.get(run + '/events', proxy)
  app.get(run + '/artifacts/:key{[a-z0-9.-]+}', proxy)
  app.post(run + '/:action{cancel|resume}', proxy)
  const ui = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }))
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
