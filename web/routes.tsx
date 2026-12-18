import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams
} from 'react-router'
import type { ReactElement } from 'react'
import type { View } from './navigation'
import { z } from 'zod'

function Redirect() {
  const id = new URLSearchParams(useLocation().pathname.slice(1)).get('run')
  return <Navigate replace to={z.uuid().safeParse(id).success ? '/runs/' + id : '/new'} />
}

export function WorkspaceRouter({ children }: { children: ReactElement }) {
  return (
    <HashRouter>
      <Routes>
        <Route path="/new" element={children} />
        <Route path="/traces/:traceId" element={children} />
        <Route path="/runs/:runId" element={children} />
        <Route path="*" element={<Redirect />} />
      </Routes>
    </HashRouter>
  )
}

export function useWorkspace() {
  const { runId, traceId } = useParams()
  const { state } = useLocation()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const viewName = params.get('view')
  const view: View = viewName === 'database' ? 'Database' : viewName === 'timeline' ? 'Timeline' : 'Graph'
  function select(key: string, value: string | null) {
    if (params.get(key) === value) return
    if (key === 'task' && !value && state?.openedTask) {
      void navigate(-1)
      return
    }
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, {
      replace: key === 'task' && !value,
      state: key === 'task' && value ? { openedTask: true } : null
    })
  }
  return {
    runId,
    traceId,
    trace: (id: string) => navigate('/traces/' + id),
    view,
    taskId: params.get('task'),
    setView: (view: View) => select('view', view === 'Graph' ? null : view.toLowerCase()),
    setTask: (id: string | null) => select('task', id),
    choose: (id?: string) => navigate(id ? '/runs/' + encodeURIComponent(id) : '/new'),
    started: (id: string) => navigate('/runs/' + encodeURIComponent(id), { replace: true })
  }
}
