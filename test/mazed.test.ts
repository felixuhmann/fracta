import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { callerWords, loadEnv, Mazed, statusBrief, suggest } from '../src/mazed.ts'
import { newRun } from '../src/state.ts'

test('suggestions name the next step and ignore the agent side of a transcript', () => {
  assert.match(suggest('Supply flight.csv'), /missing source/)
  assert.match(suggest('Display expects milliseconds'), /Seconds/)
  assert.equal(
    callerWords([
      { role: 'agent', text: 'I suggest seconds' },
      { role: 'end_user', text: '  Use seconds  ' },
      { role: 'tool', text: 'ignored' }
    ]),
    'Use seconds'
  )
  assert.equal(callerWords([{ role: 'agent', text: 'hello' }]), null)
})

test('loadEnv fills missing names and leaves existing ones', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fracta-env-'))
  const file = join(dir, '.env')
  await writeFile(file, 'MAZED_FROM_FILE=from-file\nMAZED_API_KEY=should-not-win\n# comment\n')
  const previous = process.env.MAZED_API_KEY
  const marker = 'mazed-test-' + randomUUID()
  process.env.MAZED_API_KEY = marker
  delete process.env.MAZED_FROM_FILE
  await loadEnv(file)
  assert.equal(process.env.MAZED_FROM_FILE, 'from-file')
  assert.equal(process.env.MAZED_API_KEY, marker)
  delete process.env.MAZED_FROM_FILE
  if (previous === undefined) delete process.env.MAZED_API_KEY
  else process.env.MAZED_API_KEY = previous
})

test('an incident call uses Mazed MCP and keeps only the caller’s words', async () => {
  const seen: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    seen.push((init?.method ?? 'GET') + ' ' + url)
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer mz_test')
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    if (url.endsWith('/spec') && init?.method === 'GET')
      return json({
        revision: 3,
        spec: { blocks: { front: { kind: 'conversation.agent', instructions: 'old', next: 'bye' } } }
      })
    if (url.endsWith('/spec') && init?.method === 'PUT') {
      const spec = body.spec as { blocks: { front: { instructions: string } } }
      assert.match(spec.blocks.front.instructions, /Open problem: Correction limit/)
      assert.match(spec.blocks.front.instructions, /status report/)
      return json({ revision: 4 })
    }
    if (url.endsWith('/deploy')) return json({ id: 'dep_1' }, 201)
    if (url.endsWith('/mcp')) {
      const method = body.method
      if (method === 'initialize')
        return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } })
      if (method === 'notifications/initialized') return new Response(null, { status: 202 })
      if (method === 'tools/list')
        return json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [
              {
                name: 'create_call',
                description: 'Place an outbound call',
                inputSchema: { properties: { agent_id: {}, to: {} } }
              },
              {
                name: 'get_call',
                description: 'Retrieve a call',
                inputSchema: { properties: { call_id: {} } }
              },
              {
                name: 'get_session',
                description: 'Retrieve a session',
                inputSchema: { properties: { session_id: {} } }
              }
            ]
          }
        })
      const params = body.params as { name: string; arguments: { to?: string; call_id?: string } }
      if (params.name === 'create_call') {
        assert.equal(params.arguments.to, '+4312345678')
        return json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ id: 'call_3n8v1c5z7q2b', status: 'pending', session_id: null })
              }
            ]
          }
        })
      }
      if (params.name === 'get_call')
        return json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  id: 'call_3n8v1c5z7q2b',
                  status: 'completed',
                  session_id: 'ses_w4t9y2h6r0pl'
                })
              }
            ]
          }
        })
      if (params.name === 'get_session')
        return json({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  transcript: [
                    { role: 'agent', text: 'I suggest seconds' },
                    { role: 'end_user', text: 'Use seconds' }
                  ]
                })
              }
            ]
          }
        })
    }
    throw Error('unexpected ' + url)
  }
  const mazed = new Mazed(
    {
      MAZED_API_KEY: 'mz_test',
      MAZED_AGENT_ID: 'prj_k2m9xpq7wla3',
      MAZED_PHONE: '+4312345678'
    },
    fetchImpl,
    async () => {}
  )
  const run = newRun('owner', { goal: 'Write a note' }, 1)
  run.status = 'paused'
  run.reason = 'Correction limit for root'
  run.consultation = {
    problem: run.reason,
    suggestion: suggest(run.reason),
    pending: true
  }
  assert.match(statusBrief(run), /Suggested resolution/)
  const spoken = await mazed.discuss(run, (id) => assert.equal(id, 'call_3n8v1c5z7q2b'))
  assert.equal(spoken, 'Use seconds')
  assert.ok(seen.some((line) => line.includes('https://mcp.mazed.ai/mcp')))
})
