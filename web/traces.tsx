import { useRef, useState } from 'react'
import { Download, House, Upload } from 'lucide-react'
import ky from 'ky'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { decodeTrace, encodeTrace, maxTraceBytes, type Frame, type Recording } from '../src/trace'
import type { Snapshot } from './use-run'

export function TracePicker({ open }: { open: (recording: Recording, demo: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function load(file?: File) {
    if (file && file.size > maxTraceBytes) return setError('Choose a trace smaller than 16 MiB.')
    setBusy(true)
    setError('')
    try {
      const json = file ? await file.text() : (await import('../examples/house-build.json?raw')).default
      open(decodeTrace(json), !file)
    } catch {
      setError(
        file
          ? 'Invalid or incomplete trace. Choose a Fracta v1 JSON export.'
          : 'Could not open the house demo.'
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Recorded runs">
      <div className="actions">
        <Button variant="outline" disabled={busy} onClick={() => load()}>
          <House />
          Load house demo
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <Upload />
          Import trace
        </Button>
        <Input
          hidden
          ref={input}
          type="file"
          aria-label="Trace file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void load(file)
          }}
        />
      </div>
      <p className="hint mt-2">
        Explore a house build with 120 subagents or open a JSON trace in this tab. No API key needed.
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

export function ExportTrace({ current, recording }: { current: Snapshot; recording?: Recording }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function download() {
    setBusy(true)
    setError('')
    try {
      const frames =
        recording?.frames ??
        (await ky.get('/runs/' + current.id + '/replay').json<Frame[]>()).filter(
          (frame) => frame.snapshot.revision < current.revision
        )
      if (!recording) {
        const { events, ...snapshot } = current
        frames.push({ time: events.at(-1)!.time, snapshot })
      }
      const blob = new Blob([encodeTrace({ current, frames })], { type: 'application/json' })
      if (blob.size > maxTraceBytes) return setError('Trace exceeds the 16 MiB import limit.')
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = 'fracta-' + current.id + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch {
      setError('Could not export this trace. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto transition-colors"
        disabled={busy}
        onClick={download}
        title="Includes your goal, task details and public transcript. Excludes file contents."
      >
        <Download />
        Export trace
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  )
}
