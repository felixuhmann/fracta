import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enter, layout } from '../web/layout.ts'

test('the root stays centered above its children when a branch splits', () => {
  const nodes = [
    { id: 'parse', parentId: 'telemetry' },
    { id: 'display', parentId: 'root' },
    { id: 'root' },
    { id: 'telemetry', parentId: 'root' },
    { id: 'analyze', parentId: 'telemetry' }
  ]
  const positions = layout(nodes, 240, 130)
  for (const id of ['root', 'telemetry']) {
    const parent = positions.get(id)!
    const [left, right] = nodes.filter((node) => node.parentId === id).map((node) => positions.get(node.id)!)
    assert.equal(parent.x, (left.x + right.x) / 2)
    assert.equal(left.y, parent.y + 130)
    assert.equal(right.y, left.y)
    assert.ok(right.x - left.x >= 240)
  }
  assert.equal(positions.get('root')!.x, 0)
})

test('cards on the same level have room across a full 60-task tree', () => {
  const nodes = Array.from({ length: 60 }, (_, i) => ({
    id: String(i),
    parentId: i ? String(Math.floor((i - 1) / 3)) : undefined
  }))
  const points = [...layout(nodes.reverse(), 240, 130).values()]
  assert.equal(points.length, 60)
  for (const [i, a] of points.entries()) {
    for (const b of points.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= 240 || Math.abs(a.y - b.y) >= 130)
  }
})

test('new tasks emerge at the parent, curl across the branch, and settle at their target', () => {
  const parent = { x: 0, y: 0 }
  const target = { x: 0, y: 130 }
  const start = enter(parent, target, 0)
  assert.equal(start.opacity, 0)
  assert.equal(start.y, parent.y)
  const samples = Array.from({ length: 20 }, (_, i) => enter(parent, target, i / 20))
  assert.ok(samples.some((p) => p.x > 10))
  assert.ok(samples.some((p) => p.x < -10))
  for (const t of [1, 1.3]) assert.deepEqual(enter(parent, target, t), { ...target, scale: 1, opacity: 1 })
})
