import { build } from 'vite'
import { host } from '../src/server.ts'

const watcher = await build({ build: { watch: {} } })
if (!('on' in watcher)) throw Error('Vite watch mode required')
let app: ReturnType<typeof host> | undefined
watcher.on('event', async (event) => {
  if (event.code === 'ERROR') console.error(event.error)
  if (event.code === 'END' && !app) {
    app = host(false, Number(process.env.PORT ?? 3000))
    console.log('Fracta ' + (await app).origin)
  }
})
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await watcher.close()
    await (await app)?.close()
    process.exit()
  })
