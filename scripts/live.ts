import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { host } from '../src/server.ts'
import type { Coordinator } from '../src/coordinator.ts'

type Snapshot = ReturnType<Coordinator['get']>
const app = await host(true, 0)
const output = join(homedir(), '.fracta', 'checks')
await mkdir(output, { recursive: true, mode: 0o700 })
async function run(input: object) {
  const start = Date.now()
  const response = await fetch(app.origin + '/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input)
  })
  assert.equal(response.status, 200)
  const { id } = await response.json()
  const url = app.origin + '/runs/' + id
  const headers = { cookie: response.headers.get('set-cookie')!.split(';')[0] }
  let result: Snapshot
  for (;;) {
    result = await (await fetch(url, { headers })).json()
    if (result.status !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  const { status, starts, tokens, cost, events } = result
  console.log({
    status,
    elapsedMs: Date.now() - start,
    starts,
    tokens,
    cost,
    corrections: events.filter((e) => e.message.includes(' rejected.')).length
  })
  assert.equal(status, 'completed', result.reason)
  const artifact = await fetch(url + '/artifacts/' + result.nodes[0].outputs[0].key, { headers })
  assert.equal(artifact.status, 200)
  return { result, bytes: await artifact.text() }
}

try {
  const maximum = await run({ goal: 'Find the maximum of three numbers', numbers: [4, 27, 5] })
  assert.deepEqual(JSON.parse(maximum.bytes), { maximum: 27 })
  assert.equal(maximum.result.nodes.length, 1)
  assert.ok(maximum.result.events.some((e) => e.message.startsWith('root · ready.')))
  const fixture = maximum.result.events
    .map((e) => e.message)
    .filter((s) => /^root · (grader|worker) (ready|admitted|running|completed)$/.test(s))
  await writeFile(join(output, 'maximum-events.json'), JSON.stringify(fixture, null, 2))
  if (process.argv.includes('--dashboard')) {
    const dashboard = await run({
      goal: 'Build an offline flight dashboard showing altitude over time, peak altitude and the first temperature above 80 °C.',
      csv: 'seconds,altitude_m,temp_c\n0,0,24\n2,50,80\n5,60,81'
    })
    assert.match(dashboard.bytes, /"peak_m":60,"first_alert_s":5/)
    await writeFile(join(output, 'index.html'), dashboard.bytes)
  }
} finally {
  await app.close()
}
