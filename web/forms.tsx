import { Label } from '@/components/ui/label'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ranges } from '../src/mission'
import { Input } from '@/components/ui/input'
import { bytesLimit } from '../src/defaults'
import { type FormEvent } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Snapshot, useRun } from './use-run'

type Controller = ReturnType<typeof useRun>
type Limits = Snapshot['limits']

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
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors }
  } = useForm<Limits>({ defaultValues: limits, resolver: zodResolver(ranges) })
  function submit(event: FormEvent<HTMLFormElement>) {
    const spending = event.currentTarget.elements.namedItem('spending') as HTMLInputElement
    if (spending.validity.badInput) {
      event.preventDefault()
      setError('spending', { type: 'badInput' }, { shouldFocus: true })
      return
    }
    return handleSubmit(save)(event)
  }
  return (
    <form noValidate onSubmit={submit}>
      {names.map((key) => {
        const [label, min, max, hint] = fields[key]
        const spending = key === 'spending'
        return (
          <Label key={key} className="setting">
            <span>
              {label}
              <small>{hint}</small>
            </span>
            <Input
              id={key === 'starts' ? 'limit' : key}
              {...register(
                key,
                spending
                  ? { setValueAs: (v) => (v == null || v === '' ? null : Number(v)) }
                  : { valueAsNumber: true }
              )}
              aria-invalid={!!errors[key]}
              type="number"
              step={spending ? 'any' : 1}
              min={min}
              max={max ?? undefined}
              required={!spending}
              placeholder={spending ? 'No cap' : undefined}
            />
            {errors[key] && (
              <small role="alert" className="col-span-2">
                {spending
                  ? 'Enter an amount greater than zero or leave it blank for no cap.'
                  : `Enter a whole number from ${min} to ${max}.`}
              </small>
            )}
          </Label>
        )
      })}
      <div className="sticky bottom-0 flex justify-end bg-background py-3">
        <Button>Save guardrails</Button>
      </div>
    </form>
  )
}

export function Connection({ api, done }: { api: Controller; done: () => void }) {
  const { mode, busy, connectionError: error } = api
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const key = e.currentTarget.elements.namedItem('key') as HTMLInputElement
    const result = api.connect(key.value)
    key.value = ''
    if (await result) done()
  }
  return mode?.connected && !mode.shared ? (
    <div className="stack">
      <p>
        Grok is connected. Disconnecting clears the key and stops outstanding xAI requests for your account.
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
      {mode?.shared && (
        <p>Grok is connected with the server's XAI_API_KEY. Enter your own key to use it instead.</p>
      )}
      <div className="flex justify-between">
        <Label htmlFor="key">xAI API key</Label>
        <a
          className="inline-flex items-center gap-1"
          target="_blank"
          rel="noreferrer"
          href="https://console.x.ai/"
        >
          Get a key <ArrowUpRight />
        </a>
      </div>
      <Input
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
