import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeTrace, encodeTrace } from '../src/trace.ts'
import { layout } from '../web/layout.ts'

const json = readFileSync('examples/house-build.json', 'utf8')

test('house demo replays 120 subagents, repairs failed inspections and survives export', () => {
  const { current, frames } = decodeTrace(json)
  assert.equal(current.nodes.length, 121)
  assert.equal(current.nodes.filter((n) => n.parentId === 'root').length, 12)
  assert.equal(current.nodes.filter((n) => n.role === 'worker').length, 108)
  assert.equal(frames[0].snapshot.nodes.length, 1)
  assert.equal(current.status, 'completed')
  assert.ok(
    current.nodes.every(
      (n) => n.status === 'completed' && current.events.some((e) => e.trace?.nodeId === n.id)
    )
  )
  const failures = new Set<string>()
  for (const { snapshot } of frames) {
    const done = new Set(snapshot.nodes.filter((n) => n.status === 'completed').map((n) => n.id))
    for (const n of snapshot.nodes) {
      if (n.status === 'blocked') failures.add(n.id)
      if (n.role === 'worker' && n.status === 'running') assert.ok(n.dependencies.every((id) => done.has(id)))
    }
  }
  assert.equal(failures.size, 6)
  assert.ok(current.nodes.filter((n) => failures.has(n.id)).every((n) => n.revision === 2))
  const points = layout(current.nodes, 262, 138)
  assert.equal(new Set([...points.values()].map((p) => p.x + ',' + p.y)).size, 121)
  assert.ok(Math.max(...Array.from(points.values(), (p) => Math.abs(p.x))) < 2000)
  const copy = decodeTrace(encodeTrace({ current, frames }))
  assert.deepEqual(copy.current, current)
  assert.deepEqual(copy.frames, frames)
})

test('imports reject broken trees, invalid frame references and incomplete recordings', () => {
  const data = JSON.parse(json)
  for (const changes of [
    { version: 2 },
    { events: [] },
    { frames: data.frames.slice(1, 3) },
    { nodes: [] }
  ]) {
    assert.throws(() => decodeTrace(JSON.stringify({ ...data, ...changes })))
  }
  const task = data.nodes.find((n: { parentId?: string }) => n.parentId)
  task.parentId = task.id
  assert.throws(() => decodeTrace(JSON.stringify(data)), /Invalid task parent/)
})
