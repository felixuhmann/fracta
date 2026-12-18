import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Label } from '@/components/ui/label'
import { setNonce } from 'get-nonce'
import { StrictMode, lazy, useMemo, useState } from 'react'
import { AsyncView } from './async-view'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CircleHelp, FileText, MessageSquare, Paperclip, Plus, SlidersHorizontal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Sidebar,
  SidebarHeader,
  SidebarFooter,
  SidebarContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarProvider,
  useSidebar
} from '@/components/ui/sidebar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from './modal'
import { defaults } from '../src/mission'
import { AccountMenu, authClient, AuthPage } from './auth'
import { DownloadLink, Preview, TaskDetails, Timeline, Usage } from './details'
import { Connection, Guardrails } from './forms'
import { RoleBadge, tasksFor, type Task } from './tasks'
import { useRun, type Snapshot } from './use-run'
import { Header, Outline, TaskSearch, type Panel } from './navigation'
import { WorkspaceRouter, useWorkspace } from './routes'
import { TracePicker, ExportTrace } from './traces'
import type { Recording } from '../src/trace'
import { useReplay } from './replay'
import { Composer } from './composer'
import './style.css'

const Database = lazy(() => import('./database').then((m) => ({ default: m.Database })))
const Graph = lazy(() => import('./graph').then((m) => ({ default: m.Graph })))
const Transcript = lazy(() => import('./transcript').then((m) => ({ default: m.Transcript })))
const limitKeys = Object.keys(defaults) as (keyof Snapshot['limits'])[]

type LocalTrace = { id: string; recording: Recording; demo: boolean }
function Workspace({
  email,
  route,
  local,
  setLocal
}: {
  email: string
  route: ReturnType<typeof useWorkspace>
  local?: LocalTrace
  setLocal: (trace: LocalTrace) => void
}) {
  const { view, setView, runId, taskId } = route
  const api = useRun(runId, route.started)
  const { mode, busy } = api
  const { setOpenMobile } = useSidebar()
  const recording = local?.recording
  const current = recording?.current ?? api.run
  const { run, active: replaying, controls } = useReplay(current, recording?.frames)
  const [panel, setPanel] = useState<Panel>(null)
  const [context, setContext] = useState('')
  const [reference, setReference] = useState(false)
  const [model, setModel] = useState('')
  const [draft, setDraft] = useState<{ revision?: number; limits: Snapshot['limits'] }>()
  const settings = draft && draft.revision === run?.revision ? draft.limits : (run?.limits ?? defaults)
  const tasks = useMemo(() => tasksFor(run), [run])
  const selected = !panel && tasks.find((t) => t.id === taskId)
  const inspect = (task: Task) => {
    setOpenMobile(false)
    setPanel(null)
    route.setTask(task.id)
  }
  function close() {
    if (taskId && !panel) route.setTask(null)
    if (panel === 'connection') api.clearConnectionError()
    setPanel(null)
  }
  function choose(id?: string) {
    setOpenMobile(false)
    setPanel(null)
    void route.choose(id)
    window.scrollTo(0, 0)
  }
  const finished = run?.status === 'completed' || run?.status === 'cancelled'
  const paused = run?.status === 'paused' || run?.status === 'blocked'
  const question = run?.nodes.find((n) => n.question)?.question
  const currentModel = mode?.models.includes(model) ? model : mode?.model
  const connected = mode?.connected || mode?.live
  const reconnect = !!run?.model && !mode?.models.includes(run.model)
  const result = run?.status === 'completed' ? run.nodes.find((n) => !n.parentId)?.outputs[0] : undefined
  const guardrails = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label="Run guardrails"
      title="Run guardrails"
      onClick={() => setPanel('limits')}
    >
      <SlidersHorizontal />
      Guardrails
    </Button>
  )
  const billing = (
    <p className="hint billing">
      {settings.starts} session starts ·{' '}
      {settings.spending == null ? 'No spending threshold' : 'Pause at $' + settings.spending} · Model
      requests may incur charges.
    </p>
  )
  return (
    <>
      <Header view={view} setView={setView} custom={!run} connected={!!mode?.connected} setPanel={setPanel} />
      <div className="shell">
        <Sidebar>
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  id="new"
                  isActive={!runId && !local}
                  disabled={busy}
                  onClick={() => choose()}
                >
                  <Plus />
                  New run
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <aside>
              {run && (
                <>
                  <h2>Task tree</h2>
                  <section className="outline-tree">
                    <Outline tasks={tasks} inspect={inspect} />
                  </section>
                  <Usage run={run} />
                </>
              )}
              <h2>Recent runs</h2>
              <SidebarMenu>
                {api.history.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      title={item.goal}
                      isActive={runId === item.id}
                      onClick={() => choose(item.id)}
                      disabled={busy}
                    >
                      <MessageSquare />
                      <span className="truncate">{item.goal}</span>
                      <span
                        aria-label={item.status}
                        className="status"
                        data-status={runId === item.id ? api.run?.status : item.status}
                      />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
              {!api.history.length && <p className="hint">Your runs will appear here.</p>}
            </aside>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenuButton
              onClick={() => {
                setOpenMobile(false)
                setPanel('guide')
              }}
            >
              <CircleHelp />
              How it works
            </SidebarMenuButton>
            <AccountMenu email={email} />
          </SidebarFooter>
        </Sidebar>
        <main className={!runId && !local ? 'new-run' : ''}>
          {runId && !run ? (
            busy ? (
              <output>Loading run…</output>
            ) : (
              <Button onClick={() => choose()}>Start a new run</Button>
            )
          ) : !run ? (
            <>
              <div className="eyebrow">
                <strong>Workspace</strong>
                <span id="mode">
                  {!mode
                    ? 'Connecting…'
                    : mode.connected
                      ? 'Grok connected'
                      : mode.live
                        ? 'Grok SDK · Web tools'
                        : 'Grok disconnected'}
                </span>
              </div>
              <h1>What should we work on?</h1>
              <Composer
                busy={busy}
                disabled={!connected}
                send={(goal) =>
                  api.start({
                    goal,
                    context: context.trim() || undefined,
                    model: currentModel,
                    limits: settings
                  })
                }
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={reference}
                  onClick={() => setReference(!reference)}
                >
                  <Paperclip />
                  Reference{context ? ' •' : ''}
                </Button>
                {guardrails}
                {mode?.connected && (
                  <NativeSelect
                    aria-label="Model"
                    id="model"
                    value={currentModel}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {mode.models.map((name) => (
                      <NativeSelectOption key={name}>{name}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                )}
              </Composer>
              {reference && (
                <Label className="reference" htmlFor="context">
                  Reference text
                  <Textarea
                    id="context"
                    maxLength={32000}
                    rows={4}
                    placeholder="Paste notes, data, or source material here."
                    value={context}
                    onChange={(e) => setContext(e.target.value)}
                  />
                </Label>
              )}
              {connected ? (
                billing
              ) : (
                <p className="hint billing">
                  <Button variant="link" size="inline" onClick={() => setPanel('connection')}>
                    Connect Grok
                  </Button>{' '}
                  to start a run with your xAI key.
                </p>
              )}
              {route.traceId && (
                <p className="hint">This local trace is no longer open. Load it again below.</p>
              )}
              <TracePicker
                open={(recording, demo) => {
                  const id = crypto.randomUUID()
                  setLocal({ recording, demo, id })
                  void route.trace(id)
                }}
              />
            </>
          ) : (
            <>
              <div className="eyebrow">
                <strong>
                  {local ? (local.demo ? 'House demo' : 'Imported trace') : replaying ? 'Replay' : 'Run'}
                </strong>
                <span id="mode">
                  {local ? 'Read-only · ' + (run.model ?? 'Grok SDK') : (run.model ?? 'Grok SDK · Web tools')}
                </span>
                <output id="status" className="status" data-status={run.status}>
                  {run.status}
                </output>
                {!replaying && current && <ExportTrace current={current} recording={recording} />}
              </div>
              <h1 className="run-title">{run.goal}</h1>
              {paused && !local && !replaying && (
                <section className="resolution">
                  <h2>{question ? 'Input needed' : 'Run paused'}</h2>
                  <p id="reason">{question || run.reason}</p>
                  {reconnect && <p>Reconnect to {run.model} to resume.</p>}
                  <Composer
                    key={run.revision}
                    resume
                    allowEmpty={
                      run.status === 'paused' &&
                      !question &&
                      limitKeys.some((key) => settings[key] !== run.limits[key])
                    }
                    busy={busy}
                    disabled={reconnect}
                    send={(resolution) =>
                      api.resume({
                        revision: run.revision,
                        limits: settings,
                        resolution: resolution.trim() || undefined
                      })
                    }
                  >
                    {guardrails}
                  </Composer>
                  {billing}
                </section>
              )}
              <div id="result" className="actions">
                {result && !local && !replaying && (
                  <>
                    <Button aria-label={'Preview ' + result.name} onClick={() => setPanel({ file: result })}>
                      <FileText />
                      <span>
                        Preview <span className="filename">{result.name}</span>
                      </span>
                    </Button>
                    <DownloadLink file={result} run={run} />
                  </>
                )}
                {local || replaying || finished ? (
                  controls
                ) : (
                  <Button id="cancel" disabled={busy} variant="outline" onClick={() => api.cancel()}>
                    <X />
                    Cancel run
                  </Button>
                )}
              </div>
              <div className="workspace">
                <AsyncView key={view} name={view}>
                  {view === 'Graph' ? (
                    <Graph tasks={tasks} inspect={inspect} />
                  ) : view === 'Database' ? (
                    <Database tasks={tasks} inspect={inspect} />
                  ) : (
                    <Timeline run={run} />
                  )}
                </AsyncView>
              </div>
              <div className="mobile-usage">
                <Usage run={run} />
              </div>
            </>
          )}
          {api.error && <p role="alert">{api.error}</p>}
          {api.notice && <output>{api.notice}</output>}
        </main>
      </div>
      {panel === 'search' && (
        <Modal title="Search tasks" onClose={close}>
          <TaskSearch tasks={tasks} inspect={inspect} />
        </Modal>
      )}
      {panel === 'connection' && (
        <Modal title={mode?.connected ? 'Grok connection' : 'Connect Grok'} onClose={close}>
          <Connection api={api} done={close} />
        </Modal>
      )}
      {panel === 'limits' && (
        <Modal title="Run guardrails" onClose={close}>
          <Guardrails
            limits={settings}
            save={(value) => {
              setDraft({ revision: run?.revision, limits: value })
              close()
            }}
          />
        </Modal>
      )}
      {selected && run && (
        <Modal
          inspector
          title={selected.id === 'root' ? 'Root task' : selected.id}
          badge={<RoleBadge task={selected} />}
          onClose={close}
        >
          <Tabs defaultValue="transcript">
            <TabsList variant="line">
              <TabsTrigger value="transcript">Transcript</TabsTrigger>
              <TabsTrigger value="details">Details</TabsTrigger>
            </TabsList>
            <TabsContent value="transcript">
              <AsyncView name="transcript">
                <Transcript task={selected} events={run.events} replay={replaying || !!local} />
              </AsyncView>
              <p className="hint mt-4">
                {local || replaying ? 'Recorded events.' : 'Explanations come from validated replies.'} Drafts
                and internal reasoning stay private.
              </p>
            </TabsContent>
            <TabsContent value="details">
              <TaskDetails task={selected} run={local ? undefined : run} />
            </TabsContent>
          </Tabs>
        </Modal>
      )}
      {panel && typeof panel === 'object' && run && <Preview file={panel.file} run={run} close={close} />}
      {panel === 'guide' && (
        <Modal title="How Fracta works" onClose={close}>
          <div className="stack">
            <p>
              Describe the result you want. Add reference text if the answer needs specific context. Each run
              produces a Markdown document.
            </p>
            <section>
              <h3>Follow the work</h3>
              <p>
                A grader assesses each task. A planner can split it into smaller tasks for review. The
                orchestrator coordinates workers, and a reviewer checks the final answer. Open a task to see
                its transcript.
              </p>
            </section>
            <section>
              <h3>Agent access</h3>
              <p>
                {mode?.live && !mode.connected
                  ? 'SDK workers can search and fetch the web and work with files in an isolated workspace.'
                  : 'With an xAI key, agents only receive text and declared inputs. Web tools require SDK mode without a connected key.'}{' '}
                Agents have no shell access.
              </p>
            </section>
            <section>
              <h3>Cost and privacy</h3>
              <p>
                Each role attempt can incur charges. Spending thresholds pause new attempts. Work in progress
                can still cost money. Your prompt, inputs, responses and outputs are saved for replay. Keep
                secrets out of prompts.
              </p>
            </section>
          </div>
        </Modal>
      )}
    </>
  )
}

function Account({ email }: { email: string }) {
  const [client] = useState(() => new QueryClient())
  const route = useWorkspace()
  const [local, setLocal] = useState<LocalTrace>()
  return (
    <QueryClientProvider client={client}>
      <SidebarProvider className="flex-col" defaultOpen={!document.cookie.includes('sidebar_state=false')}>
        <Workspace
          key={route.traceId ?? route.runId ?? 'new'}
          route={route}
          email={email}
          local={local?.id === route.traceId ? local : undefined}
          setLocal={setLocal}
        />
      </SidebarProvider>
    </QueryClientProvider>
  )
}

function App() {
  const { data, isPending, error, refetch } = authClient.useSession()
  if (isPending)
    return (
      <main>
        <output>Opening workspace…</output>
      </main>
    )
  if (error)
    return (
      <main>
        <p role="alert">Could not check your session.</p>
        <Button onClick={() => refetch()}>Try again</Button>
      </main>
    )
  if (!data) return <AuthPage />
  return (
    <WorkspaceRouter>
      <Account key={data.user.id} email={data.user.email} />
    </WorkspaceRouter>
  )
}

const nonce = document.querySelector<HTMLMetaElement>('meta[property=csp-nonce]')?.nonce
if (nonce) setNonce(nonce)
document.documentElement.dataset.theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
