import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bytesLimit } from '../src/contracts.ts'
import { verify } from '../src/delivery.ts'
import { createBody, initialTask, resumeBody } from '../src/mission.ts'

test('only a nonempty bounded Markdown document with the declared name is accepted', () => {
  const task = initialTask({ goal: 'Summarize the attached text' })
  verify(task, { 'answer.md': '# Summary' })
  for (const content of ['', ' ', 'bad\0text', 'é'.repeat(bytesLimit / 2 + 1)])
    assert.throws(() => verify(task, { 'answer.md': content }))
  assert.throws(() => verify(task, { 'other.md': 'Wrong file' }))
  assert.throws(() => verify({ ...task, outputs: [] }, {}))
})
test('the public API rejects old simulation requests and out-of-range budgets', () => {
  for (const extra of [
    { example: 'mission' },
    { csv: 'data' },
    { numbers: [1] },
    { limits: { spending: 0 } },
    { limits: { nodes: 501 } },
    { limits: { retries: 21 } }
  ]) {
    assert.equal(createBody.safeParse({ goal: 'Write an outline', ...extra }).success, false)
    assert.equal(resumeBody.safeParse({ revision: 1, ...extra }).success, false)
  }
})
