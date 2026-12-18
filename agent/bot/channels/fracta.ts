import {
  defineChannel,
  GET,
  DELETE,
  POST,
  type ChannelHandlerArgs,
  type ChannelStartArgs
} from '@grok/agent-sdk/channels'
import { z } from 'zod'
import { Coordinator, RequestError } from '../../../src/coordinator.ts'
import { Mazed } from '../../../src/mazed.ts'
import { Connections } from '../../../src/connections.ts'
import { FixtureDriver } from '../../../src/fixture.ts'
import { GrokDriver } from '../../../src/grok.ts'
import { createBody, resumeBody } from '../../../src/mission.ts'
import type { Run } from '../../../src/state.ts'

let connections: Connections
let services: ChannelStartArgs
let startup: Promise<Coordinator> | undefined
async function start(req: Request, auth: ChannelHandlerArgs['auth']) {
  const live = req.headers.get('x-fracta-mode') === 'live'
  connections = new Connections(live)
  const sdk = new GrokDriver(
    {
      send: (message, options) => services.send(message, { ...options, auth }),
      getSession: services.getSession,
      callTool: services.callTool,
      artifacts: services.artifacts
    },
    new URL(req.url).origin,
    req.headers.get('authorization')!.slice(7)
  )
  const fixture = new FixtureDriver()
  const files = services.host.files
  const scope = { scope: 'deployment' } as const
  const coordinator = new Coordinator(
    {
      open: (job, admission) =>
        admission.model
          ? connections.open(job, admission)
          : live
            ? sdk.open(job)
            : fixture.open(job, admission),
      recover: (job, id, admission) =>
        admission?.model ? Promise.resolve(null) : live ? sdk.recover(job, id) : fixture.recover(job, id),
      publish: (output) =>
        sdk.publish(output.sessionId?.startsWith('local-') ? { ...output, sessionId: undefined } : output)
    },
    {
      async load() {
        const runs: Run[] = []
        for (const entry of await files.list('runs/', scope)) {
          runs.push(JSON.parse((await files.read(entry.path, scope))!))
        }
        return runs
      },
      async save(run) {
        await files.write('runs/' + run.id + '.json', JSON.stringify(run), scope)
      }
    },
    undefined,
    (p) => services.waitUntil(p),
    new Mazed(process.env)
  )
  await coordinator.restore()
  return coordinator
}

function events(coordinator: Coordinator, owner: string, id: string, req: Request) {
  let last = Number(req.headers.get('last-event-id') ?? 0)
  if (!Number.isSafeInteger(last) || last < 0) throw new RequestError('Bad event cursor', 400)
  const current = coordinator.get(owner, id)
  let unsubscribe: () => void
  const body = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder()
      const send = (run: Pick<Run, 'id' | 'events' | 'status'>) => {
        if (run.id !== id) return
        for (const event of run.events.slice(last)) {
          controller.enqueue(encoder.encode('id: ' + event.id + '\ndata: ' + JSON.stringify(event) + '\n\n'))
          last = event.id
        }
        if (run.status === 'completed' || run.status === 'cancelled') {
          unsubscribe()
          controller.close()
        }
      }
      unsubscribe = coordinator.subscribe(send)
      req.signal.addEventListener('abort', unsubscribe, { once: true })
      send(current)
    },
    cancel() {
      unsubscribe()
    }
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}

type Action = (c: Coordinator, owner: string, id: string, a: ChannelHandlerArgs, req: Request) => unknown
function handle(action: Action) {
  return async (req: Request, args: ChannelHandlerArgs) => {
    const owner = req.headers.get('x-fracta-owner')
    if (!owner) return new Response(null, { status: 403 })
    try {
      const coordinator = await (startup ??= start(req, args.auth))
      const result = await action(coordinator, owner, args.params.id, args, req)
      return result instanceof Response ? result : Response.json(result)
    } catch (error) {
      if (error instanceof RequestError)
        return Response.json({ error: error.message }, { status: error.status })
      if (error instanceof z.ZodError) return Response.json({ error: 'Invalid request' }, { status: 400 })
      if (error instanceof Error && /^(Expected|Choose|Seconds|CSV exceeds)/.test(error.message))
        return Response.json({ error: error.message }, { status: 400 })
      console.error('Channel error', error instanceof Error ? error.name : 'Unknown')
      return Response.json({ error: 'The channel could not process the request' }, { status: 500 })
    }
  }
}
const querySchema = z.strictObject({})
export default defineChannel({
  onStart(args) {
    services = args
  },
  onStop() {
    startup = undefined
  },
  routes: [
    GET('/initialize', { querySchema, handler: handle(() => new Response(null, { status: 204 })) }),
    GET('/mode', { querySchema, handler: handle((_, owner) => connections.mode(owner)) }),
    POST('/connection', {
      bodySchema: z.strictObject({ key: z.string().trim().min(1).max(512) }),
      handler: handle((_, owner, _id, a) => connections.connect(owner, (a.body as { key: string }).key))
    }),
    DELETE('/connection', { querySchema, handler: handle((_, owner) => connections.disconnect(owner)) }),
    POST('/runs', {
      bodySchema: createBody,
      handler: handle((c, owner, _, a) => {
        const input = createBody.parse(a.body)
        const custom = !input.example && input.csv === undefined && !input.numbers
        const model = custom ? connections.select(owner, input.model) : undefined
        return c.create(owner, { ...input, model })
      })
    }),
    GET('/runs/:id', { querySchema, handler: handle((c, owner, id) => c.get(owner, id)) }),
    GET('/runs/:id/events', {
      querySchema,
      handler: handle((c, owner, id, _, req) => events(c, owner, id, req))
    }),
    POST('/runs/:id/resume', {
      bodySchema: resumeBody,
      handler: handle((c, owner, id, a) => {
        const run = c.get(owner, id)
        if (run.model) connections.select(owner, run.model)
        return c.resume(owner, id, resumeBody.parse(a.body))
      })
    }),
    POST('/runs/:id/voice', {
      bodySchema: z.strictObject({}),
      handler: handle((c, owner, id) => c.talk(owner, id))
    }),
    POST('/runs/:id/cancel', {
      bodySchema: z.strictObject({}),
      handler: handle((c, owner, id) => c.cancel(owner, id))
    }),
    GET('/runs/:id/artifacts/:key', {
      querySchema,
      handler: handle((c, owner, id, a) => {
        const output = c.download(owner, id, a.params.key)
        return new Response(output.content, {
          headers: {
            'content-type': output.mime + '; charset=utf-8',
            'content-disposition': 'attachment; filename="' + output.name + '"'
          }
        })
      })
    })
  ]
})
