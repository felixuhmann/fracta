import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bytesLimit, type Contract, type Files } from '../src/contracts.ts'
import { assemble, fixture, flight, parseCsv, verify, view } from '../src/delivery.ts'

const header = 'seconds,altitude_m,temp_c\n'
const csv = header + '0,0,80\n1.5,40,80.1\n6,100,92\n'
const sources = { 'flight.csv': csv }
const expected = {
  samples: [
    { seconds: 0, altitude_m: 0, temp_c: 80 },
    { seconds: 1.5, altitude_m: 40, temp_c: 80.1 },
    { seconds: 6, altitude_m: 100, temp_c: 92 }
  ],
  peak_m: 100,
  first_alert_s: 1.5
}
const html = assemble(view, JSON.stringify(expected))

function task(artifact: keyof Files, ...checks: Contract['checks']): Contract {
  return {
    id: 'check',
    goal: 'Verify delivery',
    inputs: [],
    checks,
    outputs: [{ artifact, schema: 'test', timeUnit: artifact === 'result.json' ? 'none' : 's' }]
  }
}

const parse = task('samples.json', 'samples-schema')
const analyze = task('flight.json', 'flight-schema', 'peak-matches-samples', 'first-temp-above-80')
const display = task('view.html', 'view')
const dashboard = task('index.html', 'dashboard')
const maximum = task('result.json', 'maximum')

test('CSV preserves readings and requires finite values and strictly increasing seconds', () => {
  assert.deepEqual(parseCsv(csv.replaceAll('\n', '\r\n')), expected.samples)
  for (const rows of [
    '',
    '0,2,',
    '0,2,3,4',
    '1,0x10,0',
    '1,0,1e400',
    '1,,2',
    '1,3,4\n\n2,3,4',
    '1,2,3\n1,2,4',
    '1,2,3\n0,2,4'
  ])
    assert.throws(() => parseCsv(header + rows))
  assert.throws(() => parseCsv(csv.replace('seconds', 'milliseconds')))
  assert.deepEqual(flight(parseCsv(csv)), expected)
  assert.equal(flight(parseCsv(header + '0,-3,81')).first_alert_s, 0)
})

test('worker results must preserve all source rows and strictly exceed the alert threshold', () => {
  verify(parse, { 'samples.json': JSON.stringify(expected.samples) }, sources)
  verify(analyze, { 'flight.json': JSON.stringify(expected) }, sources)
  const changed = expected.samples.map((row) => ({ ...row, seconds: row.seconds * 1000 }))
  assert.throws(() => verify(parse, { 'samples.json': JSON.stringify(changed) }, sources))
  for (const update of [
    { peak_m: 90 },
    { first_alert_s: 0 },
    { first_alert_s: 6 },
    { first_alert_s: null },
    { samples: changed },
    { samples: expected.samples.slice(1) }
  ]) {
    const text = JSON.stringify({ ...expected, ...update })
    assert.throws(() => verify(analyze, { 'flight.json': text }, sources))
  }
})

test('the chart plots each sample by elapsed time and marks the first hot point', () => {
  verify(dashboard, { 'index.html': html }, sources)
  assert.equal(html, assemble(view, JSON.stringify(expected, null, 2)))
  assert.deepEqual(
    JSON.parse(html.match(/<script type="application\/json" id="flight">([^<]+)<\/script>/)![1]),
    expected
  )
  assert.match(html, />100 m</)
  assert.match(html, />1\.5 s</)
  assert.match(html, /<circle cx="25%" cy="60%"/)
  const points = html.match(/<polyline points="([^"]+)"/)![1]
  assert.deepEqual(
    points.split(' ').map((pair) => pair.split(',').map(Number)),
    [
      [0, 100],
      [25, 60],
      [100, 0]
    ]
  )
  for (const altered of [
    html.replace(points, '0,0 100,100'),
    html.replace('>100 m<', '>99 m<'),
    html.replace('"peak_m":100', '"peak_m":0'),
    html + '<script>alert(1)</script>'
  ]) {
    assert.throws(() => verify(dashboard, { 'index.html': altered }, sources))
  }
})

test('changed data invalidates the original dashboard, and 80 °C alone produces no alert', () => {
  const changed = header + '0,-10,76\n1.5,120,80\n6,100,79'
  const data = flight(parseCsv(changed))
  assert.equal(data.first_alert_s, null)
  assert.equal(data.peak_m, 120)
  const updated = assemble(view, JSON.stringify(data))
  assert.match(updated, />120 m</)
  assert.match(updated, />No alert</)
  assert.doesNotMatch(updated, /First heat alert|NaN|Infinity/)
  assert.notEqual(updated.match(/<polyline[^>]+>/)![0], html.match(/<polyline[^>]+>/)![0])
  verify(dashboard, { 'index.html': updated }, { 'flight.csv': changed })
  assert.throws(() => verify(dashboard, { 'index.html': html }, { 'flight.csv': changed }))
})

test('single samples, signed zero and extreme finite readings produce valid SVG coordinates', () => {
  for (const rows of ['-0,0,81', '-1e308,-1e308,0\n1e308,1e308,80']) {
    const data = flight(parseCsv(header + rows))
    const result = assemble(view, JSON.stringify(data))
    assert.doesNotMatch(result, /NaN|Infinity/)
    verify(analyze, { 'flight.json': JSON.stringify(data) }, { 'flight.csv': header + rows })
    verify(dashboard, { 'index.html': result }, { 'flight.csv': header + rows })
  }
})

test('only the trusted template and numeric telemetry can enter the standalone file', () => {
  verify(display, { 'view.html': view + '\n' }, {})
  const result = assemble(view, fixture)
  assert.match(result, /default-src 'none'/)
  assert.match(result, /style-src 'sha256-/)
  assert.doesNotMatch(result, /unsafe-inline|https?:|<script(?! type="application\/json")/)
  const attack = '</script><img src=x onerror=alert(1)>'
  for (const template of [view + view, view + attack, '<main></main>']) {
    assert.throws(() => verify(display, { 'view.html': template }, {}))
    assert.throws(() => assemble(template, fixture))
  }
  for (const data of [
    { ...expected, extra: attack },
    { ...expected, peak_m: attack },
    { ...expected, samples: [{ ...expected.samples[0], temp_c: attack }] }
  ]) {
    assert.throws(() => assemble(view, JSON.stringify(data)))
  }
})

test('maximum is checked against a finite numeric array including negative decimals', () => {
  const numbers = { 'numbers.json': '[-30,-2.5,-2.5,-8]' }
  verify(maximum, { 'result.json': '{"maximum":-2.5}' }, numbers)
  for (const result of ['{}', '-2.5', '{"maximum":0}', '{"maximum":"-2.5"}', '{"maximum":-2.5,"x":0}'])
    assert.throws(() => verify(maximum, { 'result.json': result }, numbers))
  for (const input of ['[]', '[1,"3"]', '[1,1e400]', 'null', 'NaN', '{}'])
    assert.throws(() => verify(maximum, { 'result.json': '{"maximum":3}' }, { 'numbers.json': input }))
})

test('missing, oversized, malformed or incompatible files cannot be published', () => {
  for (const text of [undefined, '  ', 'bad', '{'.repeat(bytesLimit + 1)])
    assert.throws(() => verify(analyze, text === undefined ? {} : { 'flight.json': text }, sources))
  assert.throws(() => verify(dashboard, { 'index.html': html }, {}))
  assert.throws(() => verify(task('view.html', 'dashboard'), { 'view.html': view }, sources))
  const wrongUnit = task('view.html', 'view')
  wrongUnit.outputs[0].timeUnit = 'ms'
  assert.throws(() => verify(wrongUnit, { 'view.html': view }, sources))
})
