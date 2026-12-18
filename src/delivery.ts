import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { bytesLimit, type Contract, type Files } from './contracts.ts'

type Sample = { seconds: number; altitude_m: number; temp_c: number }
type Flight = { samples: Sample[]; peak_m: number; first_alert_s: number | null }

export const view = '<main>{{flight}}</main>'
export const fixture = JSON.stringify(
  flight([
    { seconds: 0, altitude_m: 0, temp_c: 80 },
    { seconds: 2, altitude_m: 24, temp_c: 81 }
  ])
)

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

export function parseCsv(csv: string): Sample[] {
  const [header, ...rows] = csv.trim().split(/\r?\n/)
  if (header !== 'seconds,altitude_m,temp_c' || !rows.length)
    throw Error('Expected seconds,altitude_m,temp_c and at least one flight.csv row')
  let previous = -Infinity
  return rows.map((row, index) => {
    const fields = row.split(',').map((s) => s.trim())
    if (fields.length !== 3 || fields.some((s) => !decimal.test(s) || !Number.isFinite(Number(s))))
      throw Error(`Expected three finite numbers on flight.csv line ${index + 2}`)
    const [seconds, altitude_m, temp_c] = fields.map((s) => Number(s) || 0)
    if (seconds <= previous) throw Error(`Seconds must increase on flight.csv line ${index + 2}`)
    previous = seconds
    return { seconds, altitude_m, temp_c }
  })
}

export function flight(samples: Sample[]): Flight {
  if (!samples.length) throw Error('Expected at least one sample')
  return {
    samples,
    peak_m: samples.reduce((peak, row) => Math.max(peak, row.altitude_m), -Infinity),
    first_alert_s: samples.find((row) => row.temp_c > 80)?.seconds ?? null
  }
}

function readJson(text: string, name: string) {
  try {
    return JSON.parse(text, (_, value) => (value === 0 ? 0 : value))
  } catch {
    throw Error(`Invalid JSON in ${name}`)
  }
}

function checkFlight(actual: Flight, expected: Flight) {
  for (const key of ['peak_m', 'first_alert_s'] as const) {
    const value = actual?.[key]
    if (value !== expected[key])
      throw Error(
        `Expected ${key} ${expected[key]}, got ${value === null || Number.isFinite(value) ? value : 'invalid value'}`
      )
  }
  if (!isDeepStrictEqual(actual, expected))
    throw Error('Expected flight.json with the original samples, peak_m and first_alert_s')
}

function checkView(template: string) {
  if (template.trim() !== view) throw Error(`Expected view.html to contain exactly ${view}`)
}

export function assemble(template: string, flightJson: string): string {
  checkView(template)
  const data = readJson(flightJson, 'flight.json')
  if (!Array.isArray(data?.samples)) throw Error('Expected samples in flight.json')
  let previous = -Infinity
  const samples = data.samples.map((row: Sample) => {
    const { seconds, altitude_m, temp_c } = row ?? {}
    if (![seconds, altitude_m, temp_c].every(Number.isFinite) || seconds <= previous)
      throw Error('Expected finite readings and increasing seconds in flight.json')
    previous = seconds
    return { seconds, altitude_m, temp_c }
  })
  const verified = flight(samples)
  checkFlight(data, verified)
  return render(verified)
}

function required(files: Files, name: keyof Files): string {
  const text = files[name]
  if (!text?.trim()) throw Error(`Missing or empty ${name}`)
  if (Buffer.byteLength(text) > bytesLimit) throw Error(`Oversized ${name}`)
  return text
}

const checkedFile: Record<Contract['checks'][number], keyof Files> = {
  'samples-schema': 'samples.json',
  'flight-schema': 'flight.json',
  'peak-matches-samples': 'flight.json',
  'first-temp-above-80': 'flight.json',
  view: 'view.html',
  dashboard: 'index.html',
  maximum: 'result.json',
  document: 'answer.md'
}

export function verify(task: Contract, outputs: Files, sources: Files): void {
  if (task.checks.includes('document')) {
    if (task.outputs.length !== 1) throw Error('Expected one document')
    const file = task.outputs[0]
    const text = required(outputs, file.artifact)
    if (
      !file.artifact.endsWith('.md') ||
      file.schema !== 'markdown-v1' ||
      file.timeUnit !== 'none' ||
      text.includes('\0')
    )
      throw Error('Expected a Markdown document')
    return
  }
  for (const check of task.checks) {
    if (!task.outputs.some((o) => o.artifact === checkedFile[check]))
      throw Error(`Missing output for ${check}`)
  }
  for (const { artifact, timeUnit } of task.outputs) {
    const text = required(outputs, artifact)
    if (artifact === 'result.json') {
      if (timeUnit !== 'none') throw Error('Expected a unitless maximum')
      const numbers = readJson(required(sources, 'numbers.json'), 'numbers.json')
      if (!Array.isArray(numbers) || !numbers.length || !numbers.every(Number.isFinite))
        throw Error('Expected a nonempty array of finite numbers in numbers.json')
      const maximum = numbers.reduce((a, b) => Math.max(a, b))
      if (!isDeepStrictEqual(readJson(text, artifact), { maximum }))
        throw Error(`Expected maximum ${maximum}`)
      continue
    }
    if (timeUnit !== 's') throw Error(`Expected seconds for ${artifact}`)
    if (artifact === 'view.html') {
      checkView(text)
      continue
    }
    const samples = parseCsv(required(sources, 'flight.csv'))
    switch (artifact) {
      case 'samples.json':
        if (!isDeepStrictEqual(readJson(text, artifact), samples))
          throw Error('Expected samples.json to preserve all flight.csv rows in seconds')
        break
      case 'flight.json':
        checkFlight(readJson(text, artifact), flight(samples))
        break
      case 'index.html':
        if (text !== render(flight(samples)))
          throw Error('Dashboard differs from the verified flight.csv chart or data')
        break
      default:
        throw Error(`Unsupported output ${artifact}`)
    }
  }
}

const style = `
*{box-sizing:border-box}
body{margin:0;color:#eff6ff;background:#0b1119;font:16px system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1040px;margin:auto;padding:clamp(24px,6vw,72px) 5%}
header,footer,figcaption{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header,footer,dt,figcaption,text{color:#a7b8ca;fill:#a7b8ca;font:13px ui-monospace,monospace}
header{letter-spacing:.12em;text-transform:uppercase}
b{color:#63e2cd}
h1{margin:20px 0 28px;font-size:clamp(32px,5vw,48px);letter-spacing:-.045em;font-weight:600}
dl{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:0 0 32px}
dl>div{border-top:1px solid #324354;padding-top:16px;min-width:0}
dd{margin:6px 0;font-size:clamp(24px,4vw,40px);letter-spacing:-.04em;overflow-wrap:anywhere}
small{color:#a7b8ca;font-size:14px}
figure{background:#111c29;border:1px solid #243549;border-radius:16px;margin:0;padding:22px}
figcaption{margin-bottom:34px}
svg[role]{display:block;width:calc(100% - 80px);margin:0 24px 44px 56px;height:clamp(190px,30vw,320px);overflow:visible}
.hot{color:#ffac78}
footer{margin-top:16px}
@media(max-width:540px){figure{padding:14px}text{font-size:11px}dt{font-size:12px}small{font-size:12px}}
`
export const styleHash = createHash('sha256').update(style).digest('base64')

function scale(from: number, to: number) {
  if (from === to) return () => 50
  const divisor = Number.isFinite(to - from) ? 1 : 2
  return (value: number) => ((value / divisor - from / divisor) / (to / divisor - from / divisor)) * 100
}

function label(value: number) {
  const rounded = Number(value.toPrecision(5))
  return String(rounded).length <= 7 && Number.isFinite(rounded) ? rounded : value.toExponential(1)
}

function chart(samples: Sample[], peak: Sample, alert?: Sample) {
  const start = samples[0].seconds
  const end = samples.at(-1)!.seconds
  const low = samples.reduce((min, row) => Math.min(min, row.altitude_m), 0)
  const high = Math.max(peak.altitude_m, 0)
  const x = scale(start, end)
  const y = scale(high, low)
  const points = samples
    .map((row) => `${x(row.seconds).toFixed(4)},${y(row.altitude_m).toFixed(4)}`)
    .join(' ')
  const grid = [0, 25, 50, 75, 100]
    .map(
      (p) => `
    <line y1="${p}%" y2="${p}%" x2="100%" stroke="#293b4f"/>
    <text x="-12" y="${p}%" dy="4" text-anchor="end">${high === low && p !== 50 ? '' : label(high * (1 - p / 100) + low * (p / 100))}</text>`
    )
    .join('')
  const times = (start === end ? [start] : [start, start / 2 + end / 2, end])
    .map((s) => `<text x="${x(s)}%" y="100%" dy="24" text-anchor="middle">${label(s)}</text>`)
    .join('')
  return `<figure>
  <figcaption><b>Altitude (m)</b><span>Time (s)</span></figcaption>
  <svg role="img" aria-label="Altitude over time in seconds. Peak ${peak.altitude_m} m at ${peak.seconds} s. ${alert ? 'First heat alert at ' + alert.seconds + ' s.' : 'No heat alert.'}">
    ${grid}${times}
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible">
      <polyline points="${points}" fill="none" stroke="#63e2cd" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    </svg>
    <circle cx="${x(peak.seconds)}%" cy="${y(peak.altitude_m)}%" r="5" fill="#63e2cd"><title>Peak at ${peak.seconds} s</title></circle>
    ${
      alert
        ? `<g stroke="#ffac78">
      <title>First above 80 °C at ${alert.seconds} s</title>
      <line x1="${x(alert.seconds)}%" x2="${x(alert.seconds)}%" y2="100%" stroke-dasharray="4 5"/>
      <circle cx="${x(alert.seconds)}%" cy="${y(alert.altitude_m)}%" r="9" fill="none" stroke-width="3"/>
    </g>`
        : ''
    }
  </svg>
</figure>`
}

function render(data: Flight) {
  const { samples, peak_m, first_alert_s } = data
  const peak = samples.find((row) => row.altitude_m === peak_m)!
  const alert = samples.find((row) => row.seconds === first_alert_s)
  const body = `
<header><b>Fracta / Flight log</b><span>${samples.length} ${samples.length === 1 ? 'sample' : 'samples'}</span></header>
<h1>Mission dashboard</h1>
<dl>
  <div><dt>Peak altitude</dt><dd>${peak_m} m</dd><small>At ${peak.seconds} s</small></div>
  <div><dt>First above 80 °C</dt><dd${alert ? ' class="hot"' : ''}>${alert ? alert.seconds + ' s' : 'No alert'}</dd>
    <small>${alert ? alert.temp_c + ' °C at ' + alert.altitude_m + ' m' : 'At or below 80 °C'}</small></div>
</dl>
${chart(samples, peak, alert)}
<footer><b>● Peak altitude</b>${alert ? '<span class="hot">◯ First heat alert</span>' : ''}</footer>
<script type="application/json" id="flight">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>
`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'sha256-${styleHash}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mission dashboard</title>
<style>${style}</style>
</head>
<body>${view.replace('{{flight}}', body)}</body>
</html>`
}
