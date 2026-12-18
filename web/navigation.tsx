import { Kbd } from '@/components/ui/kbd'
import { SidebarMenuButton, SidebarTrigger } from '@/components/ui/sidebar'
import { Input } from '@/components/ui/input'
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Check, Clock3, Moon, Network, Search, Sun, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { RoleBadge, TaskIcon, type Output, type ViewProps } from './tasks'

const views = { Graph: Network, Database: Table2, Timeline: Clock3 }
export type Panel = 'guide' | 'search' | 'connection' | 'limits' | { file: Output } | null
export type View = keyof typeof views

export function TaskSearch({ tasks, inspect }: ViewProps) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const filtered = tasks.filter((t) =>
    [t.title, t.file, t.role, t.id].some((value) => value?.toLowerCase().includes(search))
  )
  return (
    <div className="stack">
      <Input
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
        <Button variant="ghost" size="inline" key={task.id} className="nav-row" onClick={() => inspect(task)}>
          <TaskIcon task={task} />
          <span className="truncate">{task.title}</span>
          <RoleBadge task={task} />
        </Button>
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
          <SidebarMenuButton title={t.title} className="nav-row" onClick={() => inspect(t)}>
            <TaskIcon task={t} />
            <span className="truncate">{t.title}</span>
            <RoleBadge task={t} />
          </SidebarMenuButton>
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
      if (
        !custom &&
        !document.querySelector('[role=dialog]') &&
        e.key.toLowerCase() === 'k' &&
        (e.metaKey || e.ctrlKey)
      ) {
        e.preventDefault()
        setPanel((p) => (p === 'search' ? null : 'search'))
      }
    }
    window.addEventListener('keydown', search)
    return () => window.removeEventListener('keydown', search)
  }, [custom, setPanel])
  return (
    <header>
      <SidebarTrigger aria-label="Menu" title="Toggle sidebar (⌘/Ctrl B)" />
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
              <Button
                variant="ghost"
                size="inline"
                key={name}
                aria-pressed={name === view}
                onClick={() => setView(name)}
              >
                <Icon />
                {name}
              </Button>
            )
          })}
        </nav>
      )}
      <div className="header-actions">
        {!custom && (
          <Button
            variant="ghost"
            size="inline"
            className="search"
            aria-label="Search tasks"
            onClick={() => setPanel('search')}
          >
            <Search />
            <span>Search tasks</span>
            <Kbd>⌘K</Kbd>
          </Button>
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
