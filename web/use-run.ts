import { skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import ky, { isHTTPError } from 'ky'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type { Coordinator } from '../src/coordinator.ts'
import type { createBody, resumeBody } from '../src/mission.ts'
import type { snapshot } from '../src/state.ts'

export type Snapshot = ReturnType<typeof snapshot>
type History = ReturnType<Coordinator['list']>
type Create = z.input<typeof createBody>
type Resume = z.input<typeof resumeBody>
type Command =
  | { type: 'connect' | 'disconnect' }
  | { type: 'start'; input: Create }
  | { type: 'resume'; id: string; input: Resume }
  | { type: 'cancel'; id: string }

const modeSchema = z.object({
  live: z.boolean(),
  connected: z.boolean(),
  shared: z.boolean(),
  models: z.array(z.string()),
  model: z.string().optional()
})
const revision = z.object({ revision: z.int().nonnegative() }).transform((run) => run.revision)

const api = ky.create({ retry: 0 })
const modeKey = ['mode'] as const
const historyKey = ['runs'] as const
const historyOnly = { queryKey: historyKey, exact: true }
const runKey = (id?: string) => [...historyKey, id] as const
const writeKey = ['run-action'] as const
const pathFor = (id: string) => '/runs/' + encodeURIComponent(id)

function retryRead(count: number, error: Error) {
  return count < 2 && (!isHTTPError(error) || error.response.status >= 500)
}

function useRunStream(id: string | undefined) {
  const client = useQueryClient()
  const [reconnecting, setReconnecting] = useState<string>()
  useEffect(() => {
    if (!id) return
    const source = new EventSource(pathFor(id) + '/events')
    let timer: ReturnType<typeof setTimeout> | undefined
    let opened = false
    function refresh() {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void client.invalidateQueries({ queryKey: historyKey })
      }, 150)
    }
    source.onmessage = ({ lastEventId }) => {
      const current = client.getQueryData<Snapshot>(runKey(id))
      if (!lastEventId || Number(lastEventId) > (current?.revision ?? -1)) refresh()
    }
    source.onopen = () => {
      setReconnecting(undefined)
      if (opened) {
        refresh()
        void client.invalidateQueries({ queryKey: modeKey })
      }
      opened = true
    }
    source.onerror = () => setReconnecting(id)
    return () => {
      clearTimeout(timer)
      source.close()
    }
  }, [client, id])
  return id && reconnecting === id ? 'Reconnecting…' : ''
}

export function useRun(runId: string | undefined, started: (id: string) => void) {
  const client = useQueryClient()
  const mode = useQuery({
    queryKey: modeKey,
    queryFn: ({ signal }) => api.get('/mode', { signal }).json(modeSchema),
    retry: retryRead
  })
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => api.get('/runs', { signal }).json<History>(),
    select: (rows) => rows.toSorted((a, b) => b.updatedAt - a.updatedAt),
    retry: retryRead
  })
  const detail = useQuery({
    queryKey: runKey(runId),
    queryFn: runId ? ({ signal }) => api.get(pathFor(runId), { signal }).json<Snapshot>() : skipToken,
    structuralSharing: (previous, next) =>
      previous && revision.parse(previous) > revision.parse(next) ? previous : next,
    retry: retryRead
  })
  const run = detail.data ?? null
  const notice = useRunStream(
    run?.status === 'completed' || run?.status === 'cancelled' ? undefined : run?.id
  )
  const paused = run?.model && run.status === 'paused' ? run.id : undefined
  useEffect(() => {
    if (paused) void client.invalidateQueries({ queryKey: modeKey }, { cancelRefetch: false })
  }, [client, paused])

  const pending = useIsMutating({ mutationKey: writeKey })
  const key = useRef('')
  const write = useMutation({
    mutationKey: [...writeKey, runId],
    retry: false,
    networkMode: 'always',
    gcTime: 0,
    mutationFn: async (command: Command) => {
      try {
        switch (command.type) {
          case 'connect': {
            const secret = key.current
            key.current = ''
            return await api.post('/connection', { json: { key: secret } }).json(modeSchema)
          }
          case 'disconnect':
            return await api.delete('/connection').json(modeSchema)
          case 'start':
            return await api.post('/runs', { json: command.input }).json<Snapshot>()
          case 'resume':
            return await api.post(pathFor(command.id) + '/resume', { json: command.input }).json<Snapshot>()
          case 'cancel':
            return await api.post(pathFor(command.id) + '/cancel', { json: {} }).json<Snapshot>()
        }
      } catch (error) {
        if (command.type === 'connect')
          throw Error('Could not connect to Grok. Check your xAI key and try again.')
        if (command.type === 'disconnect') throw Error('Could not disconnect. Try again.')
        if (isHTTPError(error) && error.response.status === 409)
          throw Error('Check the latest run, connection and limits before trying again.')
        throw Error('Could not ' + command.type + ' the run. Check run history before trying again.')
      }
    },
    onSuccess: async (result) => {
      if ('id' in result) {
        client.setQueryData(runKey(result.id), result)
        await client.cancelQueries(historyOnly)
        void client.invalidateQueries(historyOnly)
      } else {
        await client.cancelQueries({ queryKey: modeKey })
        client.setQueryData(modeKey, result)
      }
    },
    onError: (_, command) => {
      if (command.type === 'connect' || command.type === 'disconnect') return
      void client.invalidateQueries({ queryKey: historyKey })
      void client.invalidateQueries({ queryKey: modeKey })
    }
  })

  async function submit(command: Command, secret = '') {
    if (client.isMutating({ mutationKey: writeKey })) return false
    key.current = secret
    let accepted = false
    try {
      await write.mutateAsync(command, {
        onSuccess: (result) => {
          accepted = true
          if (command.type === 'start' && 'id' in result) started(result.id)
        }
      })
      return accepted
    } catch {
      return false
    }
  }

  const connectionAction = write.variables?.type === 'connect' || write.variables?.type === 'disconnect'
  return {
    mode: mode.data ?? null,
    run,
    history: history.data ?? [],
    busy: mode.isLoading || detail.isLoading || pending > 0,
    error:
      (!connectionAction && write.error?.message) ||
      (detail.isLoadingError && 'Run unavailable') ||
      (mode.isLoadingError && 'Could not load the connection.') ||
      '',
    notice:
      notice ||
      (detail.isRefetchError && 'Could not refresh the run.') ||
      (mode.isRefetchError && 'Could not verify the connection.') ||
      (history.isError && 'Could not refresh run history.') ||
      '',
    connectionError: connectionAction ? write.error?.message : undefined,
    clearConnectionError: () => {
      if (connectionAction && write.isError) write.reset()
    },
    connect: (secret: string) => submit({ type: 'connect' }, secret.trim()),
    disconnect: () => submit({ type: 'disconnect' }),
    start: (input: Create) => submit({ type: 'start', input }),
    resume: (input: Resume) => (run ? submit({ type: 'resume', id: run.id, input }) : Promise.resolve(false)),
    cancel: () => (run ? submit({ type: 'cancel', id: run.id }) : Promise.resolve(false))
  }
}
