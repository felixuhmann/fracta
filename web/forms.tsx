import { bytesLimit } from '../src/defaults'
import { useRef, useState, type FormEvent } from 'react'
import { ArrowUpRight, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { examples } from './tasks'
import type { Example, Snapshot, useRun } from './use-run'

type Controller = ReturnType<typeof useRun>
type Limits = Snapshot['limits']
type ExampleName = NonNullable<Example>
const fields: Record<keyof Limits, [string, number, number | null, string]> = {
  starts: ['Session starts', 1, 200, 'Total attempts across all roles, including retries.'],
  nodes: ['Tasks', 1, 60, 'Total tasks including the root.'],
  depth: ['Split depth', 0, 8, 'Levels below the root. Zero prevents splits.'],
  revisions: ['Revisions', 0, 10, 'Automatic corrections per task.'],
  maxBytes: ['Output bytes', 1, bytesLimit, 'Combined file size per worker attempt.'],
  spending: [
    'Spend (USD)',
    0,
    null,
    'Pause at this cost or when cost is unknown. Pending work can still incur charges.'
  ],
  running: ['Running', 1, 8, 'Concurrent turns. The live SDK allows two across runs.'],
  outstanding: ['Outstanding', 1, 16, 'Sessions opening, queued or running across runs.'],
  queueSeconds: ['Queue time (s)', 1, 1800, 'Time to open a session and wait in the queue.'],
  turnSeconds: ['Turn time (s)', 1, 1800, 'Time per model turn.'],
  retries: ['Retries', 0, 5, 'Extra attempts after a retryable failure.']
}

export function Guardrails({ limits, save }: { limits: Limits; save: (value: Limits) => void }) {
  const names = Object.keys(fields) as (keyof Limits)[]
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const next = { ...limits }
        for (const key of names) next[key] = Number(data.get(key))
        if (!data.get('spending')) next.spending = null
        save(next)
      }}
    >
      {names.map((key) => {
        const [label, min, max, hint] = fields[key]
        return (
          <label key={key} className="setting">
            <span>
              {label}
              <small>{hint}</small>
            </span>
            <input
              id={key === 'starts' ? 'limit' : key}
              name={key}
              defaultValue={limits[key] ?? ''}
              type="number"
              step={key === 'spending' ? 'any' : 1}
              min={min}
              max={max ?? undefined}
              required={key !== 'spending'}
              placeholder="No cap"
              onInput={(e) => {
                const el = e.currentTarget
                el.setCustomValidity(
                  key === 'spending' && el.valueAsNumber <= 0 ? 'Enter a positive amount.' : ''
                )
              }}
            />
          </label>
        )
      })}
      <div className="sticky bottom-0 flex justify-end bg-background py-3">
        <Button>Save guardrails</Button>
      </div>
    </form>
  )
}

export function Connection({ api, done }: { api: Controller; done: () => void }) {
  const { mode, busy, error } = api
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const key = e.currentTarget.elements.namedItem('key') as HTMLInputElement
    const result = api.connect(key.value)
    key.value = ''
    if (await result) done()
  }
  return mode?.connected ? (
    <div className="stack">
      <p>
        Grok is connected. Disconnecting clears the key and stops outstanding xAI requests for this browser.
      </p>
      <Button
        id="disconnect"
        disabled={busy}
        onClick={async () => {
          if (await api.disconnect()) done()
        }}
      >
        Disconnect
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  ) : (
    <form className="stack" autoComplete="off" onSubmit={connect}>
      <div className="flex justify-between">
        <label htmlFor="key">xAI API key</label>
        <a
          className="inline-flex items-center gap-1"
          target="_blank"
          rel="noreferrer"
          href="https://console.x.ai/"
        >
          Get a key <ArrowUpRight />
        </a>
      </div>
      <input
        id="key"
        name="key"
        type="password"
        placeholder="xai-…"
        required
        autoComplete="off"
        spellCheck={false}
      />
      <p className="hint">
        The local server keeps your key in memory. Disconnect to clear it. Sending prompts to xAI may incur
        charges.
      </p>
      {error && <p role="alert">{error}</p>}
      <Button id="connect" disabled={busy}>
        {busy ? 'Checking…' : 'Connect Grok'}
      </Button>
    </form>
  )
}

export function EditSource({
  example,
  source,
  save
}: {
  example: ExampleName
  source: string
  save: (source: string) => void
}) {
  const [value, setValue] = useState(source)
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        save(value)
      }}
    >
      <div className="flex items-center justify-between">
        <label htmlFor="source">{examples[example].label}</label>
        {example === 'mission' && (
          <>
            <input
              hidden
              ref={file}
              id="upload-file"
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const csv = e.target.files?.[0]
                e.target.value = ''
                if (!csv) return
                if (csv.size > bytesLimit) return setError('Choose a CSV up to 128 KB.')
                try {
                  setValue(await csv.text())
                  setError('')
                } catch {
                  setError('Could not read the file.')
                }
              }}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}>
              <Upload />
              Import CSV
            </Button>
          </>
        )}
      </div>
      <textarea
        id="source"
        spellCheck={false}
        wrap="off"
        rows={example === 'mission' ? 9 : 3}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setValue(examples[example].source)
            setError('')
          }}
        >
          Reset
        </Button>
        <Button>Save input</Button>
      </div>
    </form>
  )
}

export function sourceData(example: ExampleName, value: string) {
  if (!value.trim()) return {}
  if (example === 'mission') return { csv: value }
  const fields = value.trim().split(/\s*,\s*|\s+/)
  if (fields.some((field) => !field || !Number.isFinite(Number(field))))
    throw Error('Enter numbers separated by commas or spaces.')
  return { numbers: fields.map(Number) }
}
