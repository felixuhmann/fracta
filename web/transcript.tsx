import {
  AssistantRuntimeProvider,
  getExternalStoreMessages,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime
} from '@assistant-ui/react'
import { ArrowDown, LoaderCircle, UserRound, Wrench } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Snapshot } from './use-run'
import { roles as taskRoles, Status, type Task } from './tasks'
import './transcript.css'

type TraceEvent = Snapshot['events'][number]
type Trace = NonNullable<TraceEvent['trace']>
const roles = { ...taskRoles, user: { icon: UserRound, color: '' } }

type Entry = {
  id: string
  createdAt: Date
  trace: Trace
  started?: number
  progress?: TraceEvent['progress']
}
const labels = {
  grader: 'Decision',
  planner: 'Plan',
  worker: 'Report',
  reviewer: 'Verdict',
  orchestrator: 'Update',
  user: 'Reply'
}

function conversation(events: TraceEvent[], nodeId: string) {
  const messages: Entry[] = []
  let start: Entry | undefined
  for (const { id, time, trace, progress } of events) {
    if (progress && start?.id === String(progress.startId)) start.progress = progress
    if (trace?.nodeId !== nodeId) continue
    const entry: Entry = { id: String(id), createdAt: new Date(time), trace }
    if (trace.kind === 'start') start = entry
    else if (trace.kind !== 'tool') {
      if (
        start &&
        trace.kind === 'reply' &&
        trace.role === start.trace.role &&
        trace.revision === start.trace.revision
      ) {
        entry.started = start.createdAt.getTime()
        if (messages.at(-1) === start) messages.pop()
      }
      start = undefined
    }
    messages.push(entry)
  }
  return { messages, start }
}

function duration(ms: number) {
  if (ms < 1000) return '<1s'
  const seconds = Math.floor(ms / 1000)
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <span role="timer" aria-live="off">
      {duration(now - since)} elapsed
    </span>
  )
}

function Turn({ entry, current, recordedAt }: { entry: Entry; current: boolean; recordedAt?: number }) {
  const { trace, createdAt: time, started, progress } = entry
  const active = current && recordedAt === undefined
  const bytes = progress && 'bytes' in progress ? progress.bytes : undefined
  const stage = progress && 'thinking' in progress ? 'Thinking' : 'Working'
  const { icon: Icon, color } = roles[trace.role]
  const label =
    trace.kind === 'reply' ? labels[trace.role] : trace.kind === 'start' ? 'Assignment' : trace.kind
  return (
    <MessagePrimitive.Root className="transcript-turn" data-kind={trace.kind} data-active={active}>
      <span className={'task-icon ' + color}>
        <Icon aria-hidden />
      </span>
      <div className="transcript-meta">
        <strong>{trace.role}</strong>
        <span>
          {trace.kind === 'tool' && <Wrench aria-hidden />}
          {current ? stage : label}
        </span>
        <span>Rev {trace.revision}</span>
        {started !== undefined && <span>{duration(time.getTime() - started)}</span>}
        <time dateTime={time.toISOString()} title={time.toLocaleString()}>
          {time.toLocaleTimeString('en-GB')}
        </time>
      </div>
      <p dir="auto">
        <MessagePrimitive.Parts>{({ part }) => part.type === 'text' && part.text}</MessagePrimitive.Parts>
      </p>
      {current && (
        <div className="transcript-activity" aria-live="off">
          {active && (
            <>
              <LoaderCircle aria-hidden />
              <Elapsed since={time.getTime()} />
            </>
          )}
          {recordedAt != null && <span>{duration(recordedAt - time.getTime())} elapsed</span>}
          {bytes != null && (
            <span>
              {bytes.toLocaleString()} response {bytes === 1 ? 'byte' : 'bytes'} received
            </span>
          )}
        </div>
      )}
    </MessagePrimitive.Root>
  )
}

type Props = { task: Task; events: TraceEvent[]; replay: boolean }

export function Transcript({ task, events, replay }: Props) {
  return <Conversation key={task.id} task={task} events={events} replay={replay} />
}

function Conversation({ task, events, replay }: Props) {
  const { messages, start } = useMemo(() => conversation(events, task.id), [events, task.id])
  const current =
    task.status === 'running' && start?.trace.role === task.role && start.trace.revision === task.revision
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: ({ id, createdAt, trace }) => ({
      id,
      createdAt,
      role: trace.role === 'user' ? 'user' : 'assistant',
      content: trace.text
    }),
    isDisabled: true,
    onNew: async () => {}
  })
  const live = !replay && task.status === 'running'
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="transcript">
        <div className="transcript-heading">
          <h3>{replay ? 'Recorded activity' : 'Conversation'}</h3>
          <output>
            {live ? (
              <span className="status" data-status={task.status}>
                Live
              </span>
            ) : (
              <Status task={task} />
            )}
          </output>
        </div>
        <ThreadPrimitive.Viewport
          className="transcript-feed"
          scrollToBottomOnInitialize={live || replay}
          autoScroll={live || replay}
          role="log"
          aria-label="Task conversation"
          tabIndex={0}
        >
          <div className="transcript-assignment">
            <strong>Assignment</strong>
            <p dir="auto">{task.goal}</p>
          </div>
          <ThreadPrimitive.Messages>
            {({ message }) => {
              const [entry] = getExternalStoreMessages<(typeof messages)[number]>(message)
              return (
                entry && (
                  <Turn
                    entry={entry}
                    current={current && start?.id === entry.id}
                    recordedAt={replay ? events.at(-1)?.time : undefined}
                  />
                )
              )
            }}
          </ThreadPrimitive.Messages>
          {!replay && task.status === 'assembling' && (
            <p className="transcript-empty">
              Waiting for the approved tasks to finish before checking the combined document.
            </p>
          )}
          {!messages.length && task.status !== 'assembling' && (
            <p className="transcript-empty">
              {task.status === 'queued'
                ? 'Waiting for a turn.'
                : live || task.status === 'opening'
                  ? 'Waiting for the first update…'
                  : 'No messages recorded.'}
            </p>
          )}
          <ThreadPrimitive.ScrollToBottom
            aria-label="Jump to latest message"
            className="transcript-latest"
            behavior="instant"
          >
            <ArrowDown aria-hidden /> Latest
          </ThreadPrimitive.ScrollToBottom>
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}
