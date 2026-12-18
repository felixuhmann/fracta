import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { z } from 'zod'
import type { Connections } from '../src/connections.ts'
import type { createBody, resumeBody } from '../src/mission.ts'
import type { snapshot } from '../src/state.ts'

export type Snapshot = ReturnType<typeof snapshot>
export type Example = 'mission' | 'numbers' | null
type Mode = ReturnType<Connections['mode']>

function initialSelection() {
  const params = new URLSearchParams(location.hash.slice(1))
  const id = params.get('run')
  const name = params.get('example') ?? (id ? null : 'mission')
  const example: Example = name === 'mission' || name === 'numbers' ? name : null
  return { id, example }
}

function select(example: Example, id?: string) {
  const params = new URLSearchParams()
  if (id) params.set('run', id)
  if (example || !id) params.set('example', example ?? 'custom')
  history.replaceState(null, '', '#' + params)
}

const pathFor = (id: string) => '/runs/' + encodeURIComponent(id)

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed'
}

async function request<T>(
  path: string,
  signal: AbortSignal,
  body?: unknown,
  method = body ? 'POST' : 'GET'
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw Error(typeof data?.error === 'string' ? data.error : 'Request failed (' + response.status + ')')
  }
  return response.json()
}

async function requestMode(signal: AbortSignal, change?: { key: string } | 'disconnect'): Promise<Mode> {
  const path = change ? '/connection' : '/mode'
  const { live, connected, models, model } =
    change === 'disconnect'
      ? await request<Mode>(path, signal, undefined, 'DELETE')
      : await request<Mode>(path, signal, change)
  return { live, connected, models, model }
}

export function useRun() {
  const [initial] = useState(initialSelection)
  const [example, setExample] = useState(initial.example)
  const [mode, setMode] = useState<Mode | null>(null)
  const [run, setRun] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modeWarning, setModeWarning] = useState('')
  const pending = useRef<AbortController | null>(null)

  const action = useCallback(async function submit<T>(
    load: (signal: AbortSignal) => Promise<T>,
    apply: (value: T) => void,
    failure?: string
  ) {
    if (pending.current) return false
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const value = await load(controller.signal)
      if (controller.signal.aborted) return false
      apply(value)
      return true
    } catch (err) {
      if (!controller.signal.aborted) setError(failure ?? message(err))
      return false
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null
        setBusy(false)
      }
    }
  }, [])

  useEffect(() => {
    void action(async (signal) => {
      const current = await requestMode(signal)
      signal.throwIfAborted()
      setMode(current)
      return initial.id ? request<Snapshot>(pathFor(initial.id), signal) : null
    }, setRun)
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [action, initial])

  const acceptSnapshot = useCallback((next: Snapshot) => {
    setRun((current) => (current?.id === next.id && next.revision >= current.revision ? next : current))
  }, [])

  const streamId = run && run.status !== 'completed' && run.status !== 'cancelled' ? run.id : null
  const [reconnect, setReconnect] = useState(0)
  const paused = run?.model && run.status === 'paused' ? run.id : null
  useEffect(() => {
    setModeWarning('')
    if (!paused || busy) return
    const controller = new AbortController()
    const { signal } = controller
    requestMode(signal).then(
      (current) => {
        if (!signal.aborted) setMode(current)
      },
      () => {
        if (!signal.aborted) setModeWarning('Could not verify the connection. Reload to try again.')
      }
    )
    return () => controller.abort()
  }, [paused, reconnect, busy])

  const isNewEvent = useEffectEvent((id: string) => !id || Number(id) > (run?.revision ?? -1))

  useEffect(() => {
    if (!streamId) return
    const path = pathFor(streamId)
    const source = new EventSource(path + '/events')
    const controller = new AbortController()
    const { signal } = controller
    let retry: ReturnType<typeof setTimeout> | undefined
    let fetching = false
    let queued = false
    let opened = false

    async function refresh() {
      if (signal.aborted) return
      if (fetching) {
        queued = true
        return
      }
      clearTimeout(retry)
      fetching = true
      try {
        const next = await request<Snapshot>(path, signal)
        if (signal.aborted) return
        acceptSnapshot(next)
        if (source.readyState === EventSource.OPEN) setNotice('')
      } catch {
        if (signal.aborted) return
        setNotice('Could not refresh. Retrying…')
        retry = setTimeout(refresh, 2000)
      } finally {
        fetching = false
        if (queued) {
          queued = false
          void refresh()
        }
      }
    }

    source.onopen = () => {
      if (signal.aborted) return
      setNotice('')
      if (opened) setReconnect((n) => n + 1)
      opened = true
      void refresh()
    }
    source.onmessage = (event) => {
      if (!signal.aborted && isNewEvent(event.lastEventId)) void refresh()
    }
    source.onerror = () => {
      if (!signal.aborted) setNotice('Reconnecting…')
    }
    return () => {
      controller.abort()
      clearTimeout(retry)
      source.close()
      setNotice('')
    }
  }, [streamId, acceptSnapshot])

  function choose(next: Example) {
    select(next)
    setRun(null)
    setExample(next)
    setError('')
    setNotice('')
  }

  function connect(key: string) {
    return action(
      (signal) => requestMode(signal, { key: key.trim() }),
      setMode,
      'Could not connect to Grok. Check your xAI key and try again.'
    )
  }

  function disconnect() {
    return action((signal) => requestMode(signal, 'disconnect'), setMode, 'Could not disconnect. Try again.')
  }

  function start(input: z.input<typeof createBody>) {
    return action(
      (signal) => request<Snapshot>('/runs', signal, input),
      (next) => {
        const selection = input.example ?? null
        select(selection, next.id)
        setExample(selection)
        setRun(next)
      }
    )
  }

  function update(command: 'resume' | 'cancel', input?: z.input<typeof resumeBody>) {
    if (!run) return Promise.resolve(false)
    const path = pathFor(run.id) + '/' + command
    return action((signal) => request<Snapshot>(path, signal, input ?? {}), acceptSnapshot)
  }

  return {
    mode,
    run,
    example,
    busy,
    error,
    notice: notice || modeWarning,
    choose,
    connect,
    disconnect,
    start,
    resume: (input: z.input<typeof resumeBody>) => update('resume', input),
    cancel: () => update('cancel')
  }
}
