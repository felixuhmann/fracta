import assert from 'node:assert/strict'
import test from 'node:test'
import type { Contract } from '../src/contracts.ts'
import { validateSplit } from '../src/graph.ts'

type File = Contract['outputs'][number]
function file(artifact: File['artifact']): File {
  return { artifact, schema: artifact.split('.')[0] + '-v1', timeUnit: 'none' }
}
function input(artifact: File['artifact'], from = 'source') {
  return { ...file(artifact), from }
}
function task(id: string, output: File['artifact'], ...inputs: Contract['inputs']): Contract {
  return { id, goal: 'Build ' + id, outputs: [file(output)], inputs, checks: ['document'] }
}

const source = input('context.txt')
const root = task('root', 'answer.md', source)
const research = task('research', 'part-notes.md', source)
const draft = task('draft', 'answer.md', input('part-notes.md', 'research'))
const extract = task('extract', 'part-extract.md', source)
const analyze = task('analyze', 'part-notes.md', input('part-extract.md', 'extract'))

test('nested splits keep stable ownership of exported documents', () => {
  validateSplit(root, [draft, research], [])
  validateSplit(research, [analyze, extract], [root, draft])
  const bypass = { ...draft, inputs: [input('part-notes.md', 'analyze')] }
  assert.throws(() => validateSplit(research, [extract, analyze], [root, bypass]), /export/)
})
test('rejects sibling cycles, direct parent references and cycles through a consumer of a branch export', () => {
  const cyclic = { ...extract, inputs: [input('part-notes.md', 'analyze')] }
  assert.throws(() => validateSplit(research, [cyclic, analyze], []), /cycle/i)
  const self = { ...extract, inputs: [input('part-notes.md', 'research')] }
  assert.throws(() => validateSplit(research, [self, analyze], []), /cycle/i)
  const upstream = task('upstream', 'part-source.md', input('part-notes.md', 'research'))
  const feed = [input('part-source.md', 'upstream')]
  const branch = { ...research, inputs: feed }
  const children = [{ ...extract, inputs: feed }, analyze]
  validateSplit(branch, children, [{ ...upstream, inputs: [] }])
  assert.throws(() => validateSplit(branch, children, []), /Unresolved producer/)
  assert.throws(() => validateSplit(branch, children, [upstream]), /cycle/i)
  assert.throws(() => validateSplit(branch, [extract, analyze], [{ ...upstream, inputs: [] }]), /inherit/)
})

test('rejects unresolved, undeclared and incompatible inputs and exports', () => {
  const outsider = task('outside', 'part-outside.md')
  for (const bad of [
    input('part-outside.md', 'outside'),
    input('part-outside.md'),
    input('part-source.md', 'unknown')
  ])
    assert.throws(
      () => validateSplit(research, [{ ...extract, inputs: [bad] }, analyze], [outsider]),
      /inherit/
    )
  assert.throws(
    () => validateSplit(research, [{ ...extract, inputs: [{ ...source, schema: 'unknown' }] }, analyze], []),
    /mismatch/
  )
  assert.throws(
    () =>
      validateSplit(
        research,
        [extract, { ...analyze, outputs: [{ ...file('part-notes.md'), schema: 'wrong' }] }],
        []
      ),
    /mismatch/
  )
  assert.throws(() => validateSplit(root, [extract, analyze], []), /answer.md/)
  assert.throws(
    () => validateSplit(root, [research, draft, task('duplicate', 'answer.md')], []),
    /Duplicate owner/
  )
})

test('rejects unsafe, duplicate, trivial and disconnected proposals', () => {
  assert.throws(() => validateSplit(research, [analyze], []))
  assert.throws(() => validateSplit(research, [extract, { ...analyze, id: '../unsafe' }], []))
  for (const [valid, unsafe] of [
    ['part-extract.md', '../part-extract.md'],
    ['document', 'run-shell']
  ]) {
    const proposal = JSON.stringify([extract, analyze]).replace(valid, unsafe)
    assert.throws(() => validateSplit(research, JSON.parse(proposal), []))
  }
  assert.throws(() => validateSplit(research, [extract, { ...analyze, id: 'extract' }], []), /Duplicate task/)
  assert.throws(
    () => validateSplit(research, [extract, analyze], [task('extract', 'part-other.md')]),
    /Duplicate task/
  )
  assert.throws(
    () => validateSplit(research, [extract, analyze, task('extra', 'part-extract.md')], []),
    /Duplicate owner/
  )
  assert.throws(
    () => validateSplit(research, [extract, analyze], [task('outside', 'part-extract.md')]),
    /Duplicate owner/
  )
  assert.throws(
    () => validateSplit(research, [{ ...extract, inputs: [source, source] }, analyze], []),
    /Duplicate input/
  )
  assert.throws(
    () => validateSplit(research, [extract, { ...analyze, goal: 'BUILD  RESEARCH!' }], []),
    /restates/
  )
  assert.throws(
    () => validateSplit(research, [extract, analyze, task('unused', 'part-other.md')], []),
    /unrelated/
  )
})

test('a grandchild can split while its ancestor still exports part-notes.md', () => {
  const section = task('section', 'part-other.md', ...analyze.inputs)
  const synthesis = task('synthesis', 'part-notes.md', input('part-other.md', 'section'))
  const existing = [root, research, draft, extract]
  const before = structuredClone(existing)
  validateSplit(analyze, [section, synthesis], existing)
  assert.deepEqual(existing, before)
})
