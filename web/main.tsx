import { setNonce } from 'get-nonce'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  FileInput,
  LayoutDashboard,
  Play,
  Plus,
  SlidersHorizontal,
  TrendingUp
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { defaults, bytesLimit } from '../src/defaults'
import { Database } from './database'
import { DownloadLink, Preview, TaskDetails, Timeline, Usage } from './details'
import { Connection, EditSource, Guardrails, sourceData } from './forms'
import { Graph } from './graph'
import { examples, tasksFor, type Output, type Task } from './tasks'
import { useRun, type Example, type Snapshot } from './use-run'
import { Header, Outline, TaskSearch, type Panel, type View } from './navigation'
import './style.css'

type Limits = Snapshot['limits']

function connectionLabel(mode: ReturnType<typeof useRun>['mode'], example: Example) {
  if (!mode) return 'Connecting'
  if (!example && mode.connected) return 'Grok connected'
  if (mode.live) return 'Live SDK · Billable'
  return example ? 'Local simulation' : 'Examples only'
}

function App() {
  const api = useRun()
  const { mode, run, example, busy } = api
  const [view, setView] = useState<View>('Graph')
  const [panel, setPanel] = useState<Panel>(null)
  const [goal, setGoal] = useState('')
  const [context, setContext] = useState('')
  const [sources, setSources] = useState({
    mission: examples.mission.source,
    numbers: examples.numbers.source
  })
  const [limits, setLimits] = useState<Record<string, Limits>>({})
  const [model, setModel] = useState('')
  const [message, setMessage] = useState('')
  const tasks = tasksFor(example, run)
  const selected =
    panel && typeof panel === 'object' && 'taskId' in panel ? tasks.find((t) => t.id === panel.taskId) : null
  const inspect = (task: Task) => setPanel({ taskId: task.id })
  const close = () => setPanel(null)
  const open = (file: Output) => setPanel({ file })
  const finished = run?.status === 'completed' || run?.status === 'cancelled'
  const paused = run?.status === 'paused' || run?.status === 'blocked'
  const blocked = run?.status === 'blocked' || run?.nodes.some((n) => n.status === 'blocked')
  const locked = busy || (!!run && !finished)
  const reconnect = !!run?.model && !mode?.models.includes(run.model)
  const currentModel = mode?.models.includes(model) ? model : mode?.model
  const result = run?.status === 'completed' ? run.nodes.find((n) => !n.parentId)?.outputs[0] : undefined
  const key = run?.id ?? example ?? 'custom'
  const settings = limits[key] ?? run?.limits ?? defaults
  const custom = !example && !run
  const title = example ? examples[example].title : run ? 'Custom run' : 'New run'
  const modeText = connectionLabel(mode, example)
  const guardrails = (
    <Button type="button" variant="ghost" onClick={() => setPanel('limits')}>
      <SlidersHorizontal />
      Run guardrails
    </Button>
  )
  function choose(next: Example) {
    if (run && !example && !next) {
      setGoal('')
      setContext('')
    }
    if (run) {
      setLimits((prev) => {
        const nextLimits = { ...prev }
        delete nextLimits[key]
        if (!example && !next) delete nextLimits.custom
        return nextLimits
      })
    }
    setMessage('')
    setView('Graph')
    close()
    api.choose(next)
    window.scrollTo(0, 0)
  }
  function submit(answer?: string) {
    setMessage('')
    try {
      if (run) {
        if (blocked && !answer?.trim()) return setMessage('Enter the missing input to resume.')
        const input =
          blocked && example ? sourceData(example, answer ?? '') : { resolution: answer?.trim() || undefined }
        void api.resume({ revision: run.revision, limits: settings, ...input }).then((ok) => {
          if (ok && blocked && example && answer) setSources((prev) => ({ ...prev, [example]: answer }))
        })
      } else if (example) {
        void api.start({
          example,
          goal: examples[example].goal,
          ...sourceData(example, sources[example]),
          limits: settings
        })
      } else if (goal.trim()) {
        void api.start({
          goal: goal.trim(),
          context: context.trim() || undefined,
          model: currentModel,
          limits: settings
        })
      }
    } catch (e) {
      setMessage((e as Error).message)
    }
  }
  const nav = (
    <>
      <h2>Workspace</h2>
      <button className="nav-row" id="new" disabled={locked} onClick={() => choose(null)}>
        <Plus />
        New run
      </button>
      <details open className="examples">
        <summary>
          Examples <ChevronDown />
        </summary>
        {(['mission', 'numbers'] as const).map((name) => (
          <button
            className="nav-row"
            key={name}
            id={name}
            disabled={locked}
            aria-current={example === name ? 'page' : undefined}
            onClick={() => choose(name)}
          >
            {name === 'mission' ? <LayoutDashboard /> : <TrendingUp />}
            {examples[name].title}
          </button>
        ))}
      </details>
      {tasks.length > 0 && (
        <section className="outline-tree">
          <h2>Task tree</h2>
          <Outline tasks={tasks} inspect={inspect} />
        </section>
      )}
      {run && <Usage run={run} />}
      <button className="nav-row help" onClick={() => setPanel('guide')}>
        <CircleHelp />
        How it works
        <ArrowUpRight />
      </button>
    </>
  )
  const start = (
    <Button
      id="start"
      disabled={busy || !mode || (custom && (!goal.trim() || (!mode.connected && !mode.live)))}
    >
      <Play size={14} fill="currentColor" />
      Start run
    </Button>
  )
  return (
    <>
      <Header
        view={view}
        setView={setView}
        custom={custom}
        connected={!!mode?.connected}
        setPanel={setPanel}
      />
      <div className="shell">
        <aside>{panel !== 'nav' && nav}</aside>
        <main>
          <div className="eyebrow">
            <strong>{run ? 'Run details' : example ? 'Example' : 'Workspace'}</strong>
            <span id="mode">{modeText}</span>
            {run && (
              <span role="status" id="status" className="status" data-status={run.status}>
                {run.status}
              </span>
            )}
          </div>
          <h1>{title}</h1>
          {!custom && <p className="description">{run?.goal ?? examples[example!].goal}</p>}
          {custom && (
            <form
              className="stack draft"
              onSubmit={(e) => {
                e.preventDefault()
                submit()
              }}
            >
              <label>
                Prompt
                <textarea
                  autoFocus
                  id="goal"
                  required
                  maxLength={16000}
                  rows={4}
                  placeholder="What should Fracta do?"
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              <label>
                Reference text <span className="hint">Optional</span>
                <textarea
                  id="context"
                  maxLength={32000}
                  rows={3}
                  placeholder="Paste notes, data or source material here."
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                />
              </label>
              {mode?.connected && (
                <label>
                  Model
                  <select id="model" value={currentModel} onChange={(e) => setModel(e.target.value)}>
                    {mode.models.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
              )}
              {mode?.connected || mode?.live ? (
                <p>Model requests may incur charges.</p>
              ) : (
                <p>Connect Grok to start your own run, or choose a local example.</p>
              )}
              <div className="actions">
                {start}
                {guardrails}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setGoal('')
                    setContext('')
                    setLimits({ ...limits, custom: defaults })
                  }}
                >
                  Reset
                </Button>
              </div>
            </form>
          )}
          {!run && example && (
            <form
              className="actions"
              onSubmit={(e) => {
                e.preventDefault()
                submit()
              }}
            >
              {start}
              <Button type="button" variant="outline" onClick={() => setPanel('input')}>
                <FileInput />
                Edit input
              </Button>
              {guardrails}
            </form>
          )}
          {run && (
            <>
              {paused && (
                <form
                  id="resume"
                  className="stack"
                  key={run.revision}
                  onSubmit={(e) => {
                    e.preventDefault()
                    submit(String(new FormData(e.currentTarget).get('answer')))
                  }}
                >
                  <h2>{blocked ? 'Input needed' : 'Run paused'}</h2>
                  <p id="reason">{run.nodes.find((n) => n.status === 'blocked')?.question || run.reason}</p>
                  {reconnect && <p>Reconnect to {run.model} to resume this run.</p>}
                  <label>
                    {blocked && example ? examples[example].label : 'Resolution'}
                    <textarea
                      name="answer"
                      id="answer"
                      rows={2}
                      required={blocked}
                      maxLength={blocked && example ? bytesLimit : 16000}
                    />
                  </label>
                  <div className="actions">
                    <Button disabled={busy || reconnect}>Resume run</Button>
                    {guardrails}
                  </div>
                </form>
              )}
              <div id="result" className="actions">
                {result && (
                  <>
                    <Button onClick={() => open(result)}>
                      <FileInput />
                      Preview {result.name}
                    </Button>
                    <DownloadLink file={result} run={run} />
                  </>
                )}
                {finished ? (
                  <Button variant="outline" onClick={() => choose(null)}>
                    <Plus />
                    New run
                  </Button>
                ) : (
                  <Button id="cancel" disabled={busy} variant="outline" onClick={() => api.cancel()}>
                    Cancel run
                  </Button>
                )}
              </div>
            </>
          )}
          {(message || api.error) && <p role="alert">{message || api.error}</p>}
          {api.notice && <p role="status">{api.notice}</p>}
          {!custom && (
            <div className="workspace">
              {view === 'Graph' ? (
                <Graph key={key} tasks={tasks} inspect={inspect} />
              ) : view === 'Database' ? (
                <Database key={key} tasks={tasks} inspect={inspect} />
              ) : (
                <Timeline run={run} />
              )}
            </div>
          )}
          {run && (
            <div className="mobile-usage">
              <Usage run={run} />
            </div>
          )}
        </main>
      </div>
      {panel === 'nav' && (
        <Dialog title="Fracta" onClose={close}>
          {nav}
        </Dialog>
      )}
      {panel === 'search' && (
        <Dialog title="Search tasks" onClose={close}>
          <TaskSearch tasks={tasks} inspect={inspect} />
        </Dialog>
      )}
      {panel === 'connection' && (
        <Dialog title={mode?.connected ? 'Grok connection' : 'Connect Grok'} onClose={close}>
          <Connection api={api} done={close} />
        </Dialog>
      )}
      {panel === 'limits' && (
        <Dialog title="Run guardrails" onClose={close}>
          <Guardrails
            limits={settings}
            save={(value) => {
              setLimits({ ...limits, [key]: value })
              close()
            }}
          />
        </Dialog>
      )}
      {panel === 'input' && example && (
        <Dialog title="Edit input" onClose={close}>
          <EditSource
            source={sources[example]}
            example={example}
            save={(v) => {
              setSources({ ...sources, [example]: v })
              setMessage('')
              close()
            }}
          />
        </Dialog>
      )}
      {selected && (
        <Dialog title={example ? selected.title : 'Task details'} onClose={close}>
          <TaskDetails task={selected} open={open} />
        </Dialog>
      )}
      {panel && typeof panel === 'object' && 'file' in panel && run && (
        <Preview file={panel.file} run={run} close={close} />
      )}
      {panel === 'guide' && (
        <Dialog title="How Fracta works" onClose={close}>
          <div className="stack">
            <p>
              Choose New run to describe a result and add reference text.{' '}
              {mode?.live
                ? 'Examples use billable SDK sessions.'
                : 'Examples run locally without an API key. Your own prompts require a key and may incur charges.'}
            </p>
            <section>
              <h3>Follow the task tree</h3>
              <p>
                A grader decides whether to split a task, ask for input, or send it to a worker. A reviewer
                checks each split. Select a task to inspect decisions, dependencies, and files.
              </p>
            </section>
            <section>
              <h3>Manage the budget</h3>
              <p>
                Each grader, planner, reviewer, and worker attempt uses a session start. Adjust Run guardrails
                before starting or resuming. Used starts carry over.
              </p>
            </section>
            <section>
              <h3>Check the result</h3>
              <p>
                A separate reviewer checks your custom answer. Preview or download the result when the run
                completes. Markdown appears as plain text.
              </p>
            </section>
          </div>
        </Dialog>
      )}
    </>
  )
}
const nonce = document.querySelector<HTMLMetaElement>('meta[property=csp-nonce]')?.nonce
if (nonce) setNonce(nonce)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
