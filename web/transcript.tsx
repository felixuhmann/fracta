import {
  AssistantRuntimeProvider,
  getExternalStoreMessages,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime
} from '@assistant-ui/react'
import { ArrowDown, UserRound, Wrench } from 'lucide-react'
import { useMemo } from 'react'
import type { Snapshot } from './use-run'
import { roles as taskRoles, Status, type Task } from './tasks'
import './transcript.css'

type TraceEvent = Snapshot['events'][number]
type Trace = NonNullable<TraceEvent['trace']>
const roles = { ...taskRoles, user: { icon: UserRound, color: '' } }

function Turn({ trace, time }: { trace: Trace; time: Date }) {
  const { icon: Icon, color } = roles[trace.role]
  return (
    <MessagePrimitive.Root className="transcript-turn" data-kind={trace.kind}>
      <span className={'task-icon ' + color}>
        <Icon aria-hidden />
      </span>
      <div className="transcript-meta">
        <strong>{trace.role}</strong>
        {trace.kind !== 'reply' && (
          <span>
            {trace.kind === 'tool' && <Wrench aria-hidden />}
            {trace.kind}
          </span>
        )}
        <span>Rev {trace.revision}</span>
        <time dateTime={time.toISOString()} title={time.toLocaleString()}>
          {time.toLocaleTimeString('en-GB')}
        </time>
      </div>
      <p dir="auto">
        <MessagePrimitive.Parts>{({ part }) => part.type === 'text' && part.text}</MessagePrimitive.Parts>
      </p>
    </MessagePrimitive.Root>
  )
}

type Props = { task: Task; events: TraceEvent[]; replay: boolean }

export function Transcript({ task, events, replay }: Props) {
  return <Conversation key={task.id} task={task} events={events} replay={replay} />
}

function Conversation({ task, events, replay }: Props) {
  const messages = useMemo(
    () =>
      events.flatMap(({ id, time, trace }) =>
        trace?.nodeId === task.id ? [{ id: String(id), createdAt: new Date(time), trace }] : []
      ),
    [events, task.id]
  )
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
  const live = !replay && ['opening', 'running', 'assembling'].includes(task.status)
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
              return entry && <Turn trace={entry.trace} time={entry.createdAt} />
            }}
          </ThreadPrimitive.Messages>
          {!messages.length && (
            <p className="transcript-empty">
              {live ? 'Waiting for the first update…' : 'No messages recorded.'}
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
