import assert from 'node:assert/strict'
import test from 'node:test'
import type { Contract } from '../src/contracts.ts'
import { validateSplit } from '../src/graph.ts'

type File = Contract['outputs'][number]
function file(artifact: File['artifact']): File {
  return { artifact, schema: artifact.split('.')[0] + '-v1', timeUnit: 's' }
}
function input(artifact: File['artifact'], from = 'source') {
  return { ...file(artifact), from }
}
function task(id: string, output: File['artifact'], ...inputs: Contract['inputs']): Contract {
  return { id, goal: 'Build ' + id, outputs: [file(output)], inputs, checks: ['flight-schema'] }
}

const csv = input('flight.csv')
const fixture = { ...input('fixture.json'), schema: 'flight-v1' }
const root = task('root', 'index.html', csv, fixture)
const telemetry = task('telemetry', 'flight.json', csv)
const display = task('display', 'view.html', fixture, input('flight.json', 'telemetry'))
const parse = task('parse', 'samples.json', csv)
const analyze = task('analyze', 'flight.json', input('samples.json', 'parse'))

test('assembles the dashboard, then splits telemetry without changing its public producer ID', () => {
  validateSplit(root, [display, telemetry], [])
  assert.throws(() => validateSplit(root, [telemetry, { ...display, inputs: [fixture] }], []), /fixture/)
  validateSplit(telemetry, [analyze, parse], [root, display])
  const bypass = { ...display, inputs: [fixture, input('flight.json', 'analyze')] }
  assert.throws(() => validateSplit(telemetry, [parse, analyze], [root, bypass]), /export/)
})

test('a fixture-backed view checks the flight interface without waiting for flight data', () => {
  const producer = { ...telemetry, inputs: [csv, input('view.html', 'display')] }
  validateSplit(root, [display, producer], [])
  for (const change of [{ timeUnit: 'ms' }, { schema: 'flight-v2' }] as const) {
    const incompatible = { ...input('flight.json', 'telemetry'), ...change }
    assert.throws(
      () => validateSplit(root, [producer, { ...display, inputs: [fixture, incompatible] }], []),
      /mismatch/
    )
  }
  assert.throws(() => validateSplit(root, [telemetry, { ...display, inputs: [] }], []), /fixture/)
})

test('rejects sibling cycles, direct parent references and cycles through a consumer of a branch export', () => {
  const cyclic = { ...parse, inputs: [input('flight.json', 'analyze')] }
  assert.throws(() => validateSplit(telemetry, [cyclic, analyze], []), /cycle/i)
  const self = { ...parse, inputs: [input('flight.json', 'telemetry')] }
  assert.throws(() => validateSplit(telemetry, [self, analyze], []), /cycle/i)
  const upstream = task('upstream', 'flight.csv', input('flight.json', 'telemetry'))
  const feed = [input('flight.csv', 'upstream')]
  const branch = { ...telemetry, inputs: feed }
  const children = [{ ...parse, inputs: feed }, analyze]
  validateSplit(branch, children, [{ ...upstream, inputs: [] }])
  assert.throws(() => validateSplit(branch, children, []), /Unresolved producer/)
  assert.throws(() => validateSplit(branch, children, [upstream]), /cycle/i)
  assert.throws(() => validateSplit(branch, [parse, analyze], [{ ...upstream, inputs: [] }]), /inherit/)
})

test('rejects unresolved, undeclared and incompatible inputs and exports', () => {
  const outsider = task('outside', 'numbers.json')
  for (const bad of [input('numbers.json', 'outside'), input('numbers.json'), input('flight.csv', 'unknown')])
    assert.throws(
      () => validateSplit(telemetry, [{ ...parse, inputs: [bad] }, analyze], [outsider]),
      /inherit/
    )
  assert.throws(
    () => validateSplit(telemetry, [{ ...parse, inputs: [{ ...csv, schema: 'unknown' }] }, analyze], []),
    /mismatch/
  )
  assert.throws(
    () =>
      validateSplit(
        telemetry,
        [parse, { ...analyze, outputs: [{ ...file('flight.json'), timeUnit: 'ms' }] }],
        []
      ),
    /mismatch/
  )
  assert.throws(() => validateSplit(root, [parse, analyze], []), /view.html/)
  assert.throws(
    () => validateSplit(root, [telemetry, display, task('duplicate', 'index.html')], []),
    /assembler/
  )
})

test('rejects unsafe, duplicate, trivial and disconnected proposals', () => {
  assert.throws(() => validateSplit(telemetry, [analyze], []))
  assert.throws(() => validateSplit(telemetry, [parse, { ...analyze, id: '../unsafe' }], []))
  for (const [valid, unsafe] of [
    ['samples.json', '../samples.json'],
    ['flight-schema', 'run-shell']
  ]) {
    const proposal = JSON.stringify([parse, analyze]).replace(valid, unsafe)
    assert.throws(() => validateSplit(telemetry, JSON.parse(proposal), []))
  }
  assert.throws(() => validateSplit(telemetry, [parse, { ...analyze, id: 'parse' }], []), /Duplicate task/)
  assert.throws(
    () => validateSplit(telemetry, [parse, analyze], [task('parse', 'result.json')]),
    /Duplicate task/
  )
  assert.throws(
    () => validateSplit(telemetry, [parse, analyze, task('extra', 'samples.json')], []),
    /Duplicate owner/
  )
  assert.throws(
    () => validateSplit(telemetry, [parse, analyze], [task('outside', 'samples.json')]),
    /Duplicate owner/
  )
  assert.throws(
    () => validateSplit(telemetry, [{ ...parse, inputs: [csv, csv] }, analyze], []),
    /Duplicate input/
  )
  assert.throws(
    () => validateSplit(telemetry, [parse, { ...analyze, goal: 'BUILD  TELEMETRY!' }], []),
    /restates/
  )
  assert.throws(
    () => validateSplit(telemetry, [parse, analyze, task('unused', 'result.json')], []),
    /unrelated/
  )
})

test('a display fixture must match even if both siblings agree on a different unit', () => {
  for (const change of [{ timeUnit: 'ms' } as const, { schema: 'flight-v2' }]) {
    const output = { ...file('flight.json'), ...change }
    const viewTask = { ...display, inputs: [fixture, { ...output, from: 'telemetry' }] }
    assert.throws(() => validateSplit(root, [{ ...telemetry, outputs: [output] }, viewTask], []), /fixture/)
  }
})

test('a grandchild can split while its ancestor still exports flight.json', () => {
  const peak = task('peak', 'result.json', ...analyze.inputs)
  const alert = task('alert', 'flight.json', input('result.json', 'peak'))
  const existing = [root, telemetry, display, parse]
  const before = structuredClone(existing)
  validateSplit(analyze, [peak, alert], existing)
  assert.deepEqual(existing, before)
})
