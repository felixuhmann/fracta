import {
  defineChannel,
  GET,
  POST,
  type ChannelHandlerArgs,
  type ChannelStartArgs
} from '@grok/agent-sdk/channels'
import { z } from 'zod'
import { Coordinator, RequestError } from '../../../src/coordinator.ts'
import { FixtureDriver } from '../../../src/fixture.ts'
import { GrokDriver } from '../../../src/grok.ts'
import { createBody, resumeBody } from '../../../src/mission.ts'
import type { Run } from '../../../src/state.ts'

let services: ChannelStartArgs
let startup: Promise<Coordinator> | undefined
async function start(req: Request, auth: ChannelHandlerArgs['auth']) {
  const live = req.headers.get('x-fracta-mode') === 'live'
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
    live
      ? sdk
      : {
          open: (job) => fixture.open(job),
          recover: (job, id) => fixture.recover(job, id),
          publish: (output) => sdk.publish({ ...output, sessionId: undefined })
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
    90000,
    (p) => services.waitUntil(p)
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
    POST('/runs', {
      bodySchema: createBody,
      handler: handle((c, owner, _, a) => c.create(owner, createBody.parse(a.body)))
    }),
    GET('/runs/:id', { querySchema, handler: handle((c, owner, id) => c.get(owner, id)) }),
    GET('/runs/:id/events', {
      querySchema,
      handler: handle((c, owner, id, _, req) => events(c, owner, id, req))
    }),
    POST('/runs/:id/resume', {
      bodySchema: resumeBody,
      handler: handle((c, owner, id, a) => c.resume(owner, id, resumeBody.parse(a.body)))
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
