import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Check, Clock3, Menu, Moon, Network, Search, Sun, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TaskIcon, type Output, type ViewProps } from './tasks'

const views = { Graph: Network, Database: Table2, Timeline: Clock3 }
export type Panel =
  | 'guide'
  | 'search'
  | 'connection'
  | 'input'
  | 'limits'
  | 'nav'
  | { taskId: string }
  | { file: Output }
  | null
export type View = keyof typeof views

export function TaskSearch({ tasks, inspect }: ViewProps) {
  const [query, setQuery] = useState('')
  const filtered = tasks.filter((t) =>
    [t.title, t.goal, t.file, t.id].join(' ').toLowerCase().includes(query.toLowerCase())
  )
  return (
    <div className="stack">
      <input
        autoFocus
        placeholder="Search tasks and files"
        aria-label="Search tasks and files"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && filtered[0]) {
            e.preventDefault()
            inspect(filtered[0])
          }
        }}
      />
      {!filtered.length && <p>No matching tasks</p>}
      {filtered.map((task) => (
        <button key={task.id} className="nav-row" onClick={() => inspect(task)}>
          <TaskIcon task={task} />
          <span className="truncate">{task.title}</span>
        </button>
      ))}
    </div>
  )
}

export function Outline({ tasks, inspect, parentId }: ViewProps & { parentId?: string }) {
  const nodes = tasks.filter((t) => t.parentId === parentId)
  if (!nodes.length) return null
  return (
    <ul>
      {nodes.map((t) => (
        <li key={t.id}>
          <button title={t.title} className="nav-row" onClick={() => inspect(t)}>
            <TaskIcon task={t} />
            <span className="truncate">{t.title}</span>
          </button>
          <Outline tasks={tasks} inspect={inspect} parentId={t.id} />
        </li>
      ))}
    </ul>
  )
}

export function Header({
  view,
  setView,
  custom,
  connected,
  setPanel
}: {
  view: View
  setView: (name: View) => void
  custom: boolean
  connected: boolean
  setPanel: Dispatch<SetStateAction<Panel>>
}) {
  const [light, setLight] = useState(() => localStorage.getItem('theme') === 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    localStorage.setItem('theme', light ? 'light' : 'dark')
  }, [light])
  useEffect(() => {
    const search = (e: KeyboardEvent) => {
      if (!custom && e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setPanel((p) => (p === 'search' ? null : 'search'))
      }
    }
    window.addEventListener('keydown', search)
    return () => window.removeEventListener('keydown', search)
  }, [custom])
  return (
    <header>
      <Button
        variant="ghost"
        size="icon"
        className="mobile-nav"
        aria-label="Menu"
        onClick={() => setPanel('nav')}
      >
        <Menu />
      </Button>
      <div className="brand">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path fill="currentColor" d="M0 28 7.5 15 15 28ZM8.5 13.5 16 .5l7.5 13ZM17 28l7.5-13L32 28Z" />
        </svg>
        FRACTA
      </div>
      {!custom && (
        <nav aria-label="View">
          {(Object.keys(views) as (keyof typeof views)[]).map((name) => {
            const Icon = views[name]
            return (
              <button key={name} aria-pressed={name === view} onClick={() => setView(name)}>
                <Icon />
                {name}
              </button>
            )
          })}
        </nav>
      )}
      <div className="header-actions">
        {!custom && (
          <button className="search" aria-label="Search tasks" onClick={() => setPanel('search')}>
            <Search />
            <span>Search tasks</span>
            <kbd>⌘K</kbd>
          </button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={'Switch to ' + (light ? 'dark' : 'light') + ' theme'}
          onClick={() => setLight(!light)}
        >
          {light ? <Moon /> : <Sun />}
        </Button>
        <Button variant="outline" onClick={() => setPanel('connection')}>
          {connected ? (
            <>
              <Check />
              Connected
            </>
          ) : (
            'Connect Grok'
          )}
        </Button>
      </div>
    </header>
  )
}
