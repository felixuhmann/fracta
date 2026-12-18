import { Slider } from '@/components/ui/slider'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useQuery } from '@tanstack/react-query'
import { useState, useEffect } from 'react'
import ky from 'ky'
import { Pause, Play, RotateCcw, StepBack, StepForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Frame } from '../src/trace'
import type { Snapshot } from './use-run'

export function useReplay(current: Snapshot | null, local?: Frame[]) {
  const [index, setIndex] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(local && local.length > 200 ? 5 : 1)
  const active = index !== null
  const { data: remote = [], error } = useQuery({
    queryKey: ['replay', current?.id, current?.revision],
    enabled: active && !!current && !local,
    queryFn: ({ signal }) => ky.get('/runs/' + current!.id + '/replay', { signal, retry: 0 }).json<Frame[]>(),
    staleTime: Infinity
  })
  const frames = local ?? remote
  const frame = frames[index ?? -1]
  const next = frames[(index ?? -1) + 1]
  useEffect(() => {
    if (!playing || !frame) return
    if (!next) return
    const timer = setTimeout(
      () => {
        setIndex((i) => (i === null ? null : i + 1))
        if (next === frames.at(-1)) setPlaying(false)
      },
      Math.max(0, next.time - frame.time) / speed
    )
    return () => clearTimeout(timer)
  }, [frame, next, playing, speed, frames])
  const run =
    frame && current
      ? { ...frame.snapshot, events: current.events.slice(0, frame.snapshot.revision) }
      : current
  function seek(position: number | null) {
    setPlaying(false)
    setIndex(position)
  }
  const controls = !active ? (
    <Button variant="outline" aria-label="Replay run" onClick={() => seek(0)}>
      <RotateCcw />
      <span>
        Replay<span className="replay-label"> run</span>
      </span>
    </Button>
  ) : (
    <section className="playback" aria-label="Replay controls">
      {!local && error ? (
        <p role="alert">Could not load playback.</p>
      ) : !frame ? (
        <p>Loading recording…</p>
      ) : (
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous step"
            disabled={!index}
            onClick={() => seek(index - 1)}
          >
            <StepBack />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            disabled={frames.length === 1}
            aria-label={playing ? 'Pause playback' : 'Play recording'}
            onClick={() => {
              if (!next) setIndex(0)
              setPlaying(!playing)
            }}
          >
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next step"
            disabled={!next}
            onClick={() => seek(index + 1)}
          >
            <StepForward />
          </Button>
          <Slider
            className="flex-1"
            aria-label="Recording position"
            min={0}
            max={Math.max(1, frames.length - 1)}
            disabled={frames.length === 1}
            value={[index]}
            onValueChange={([value]) => seek(value)}
          />
          <time>{new Date(frame.time).toLocaleTimeString('en-GB')}</time>
          <NativeSelect
            aria-label="Playback speed"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {[0.25, 0.5, 1, 2, 5, 10].map((n) => (
              <NativeSelectOption key={n} value={n}>
                {n}×
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </>
      )}
      <Button variant="outline" size="sm" onClick={() => seek(null)}>
        Exit replay
      </Button>
      {frame && local && (
        <p className="hint basis-full truncate px-2" title={run?.events.at(-1)?.message}>
          {run?.events.at(-1)?.message}
        </p>
      )}
    </section>
  )
  return { run, active, controls }
}
