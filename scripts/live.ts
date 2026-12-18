import assert from 'node:assert/strict'
import { host } from '../src/server.ts'
import type { Coordinator } from '../src/coordinator.ts'

type Snapshot = ReturnType<Coordinator['get']>
const app = await host(true, 0)
try {
  const start = Date.now()
  const response = await fetch(app.origin + '/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      goal: 'Write a one-sentence meeting reminder with the day and room from the supplied notes.',
      context: 'The meeting is on Monday in room B12.'
    })
  })
  assert.equal(response.status, 200)
  const { id } = await response.json()
  const url = app.origin + '/runs/' + id
  const headers = { cookie: response.headers.get('set-cookie')!.split(';')[0] }
  let result: Snapshot
  for (;;) {
    const snapshot = await fetch(url, { headers })
    assert.equal(snapshot.status, 200)
    result = await snapshot.json()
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
  assert.equal(result.nodes.length, 1)
  assert.ok(events.some((e) => e.message.startsWith('root · ready.')))
  assert.ok(events.some((e) => e.message.startsWith('root review. Approved the answer.')))
  const [output] = result.nodes[0].outputs
  assert.equal(output.name, 'answer.md')
  const artifact = await fetch(url + '/artifacts/' + output.key, { headers })
  assert.equal(artifact.status, 200)
  assert.match(artifact.headers.get('content-type') ?? '', /^text\/markdown\b/)
  const answer = await artifact.text()
  assert.match(answer, /\bMonday\b/i)
  assert.match(answer, /\bB12\b/i)
} finally {
  await app.close()
}
