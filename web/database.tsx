import * as Dropdown from '@radix-ui/react-dropdown-menu'
import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Group,
  Check,
  File,
  Filter,
  ListTree,
  Search,
  CircleDashed,
  UserRound,
  Type,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Status, TaskIcon, type ViewProps, type Task } from './tasks'

export function Database({ tasks, inspect }: ViewProps) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const parent = (t: Task) => (t.parentId ? byId.get(t.parentId)?.title : '—')
  const columns = [
    { label: 'Task', icon: Type, value: (t: Task) => t.title },
    { label: 'Status', icon: CircleDashed, value: (t: Task) => t.status },
    tasks[0]?.node
      ? { label: 'Role', icon: UserRound, value: (t: Task) => t.node?.role }
      : { label: 'Parent', icon: ListTree, value: parent },
    { label: 'Output', icon: File, value: (t: Task) => t.file },
    { label: 'Depends on', icon: ListTree, value: (t: Task) => t.dependencies.join(', ') }
  ]
  const [group, setGroup] = useState('')
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState<{ index: number; descending: boolean }>()
  const statuses = new Set(tasks.map((task) => task.status))
  const rows = tasks.filter(
    (t) =>
      (!status || t.status === status) &&
      [t.id, t.goal, ...columns.map((c) => c.value(t))]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )
  if (sort) {
    const { value } = columns[sort.index]
    rows.sort((a, b) => (value(a) ?? '').localeCompare(value(b) ?? '') * (sort.descending ? -1 : 1))
  }
  const groups = Map.groupBy(rows, (t) =>
    group === 'Parent' ? (t.parentId ?? '') : group === 'Status' ? t.status : ''
  )
  return (
    <section className="database" aria-label="Task database">
      <div className="flex items-center gap-2 py-3">
        <label className="table-search">
          <Search />
          <input
            type="search"
            placeholder="Search tasks"
            aria-label="Search table"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <Button size="sm" variant="outline">
              <Filter />
              {status || 'Filter'}
            </Button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={6} className="menu">
              <Dropdown.Label>Filter by status</Dropdown.Label>
              {['', ...statuses].map((s) => (
                <Dropdown.Item key={s} onSelect={() => setStatus(s)}>
                  {s || 'All statuses'}
                  {s === status && <Check />}
                </Dropdown.Item>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <Button size="sm" variant="outline">
              <Group />
              {group || 'Group'}
            </Button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={6} className="menu">
              <Dropdown.Label>Group by</Dropdown.Label>
              {['', 'Parent', 'Status'].map((s) => (
                <Dropdown.Item
                  key={s}
                  onSelect={() => {
                    setGroup(s)
                    setCollapsed([])
                  }}
                >
                  {s || 'None'}
                  {s === group && <Check />}
                </Dropdown.Item>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
        {(query || sort || status) && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Clear filters and sorting"
            onClick={() => {
              setStatus('')
              setQuery('')
              setSort(undefined)
            }}
          >
            <X />
          </Button>
        )}
      </div>
      <div className="overflow-auto">
        <table>
          <thead>
            <tr>
              {columns.map(({ label, icon: Icon }, index) => (
                <th
                  key={label}
                  aria-sort={sort?.index === index ? (sort.descending ? 'descending' : 'ascending') : 'none'}
                >
                  <button
                    onClick={() =>
                      setSort(
                        sort?.index !== index
                          ? { index, descending: false }
                          : sort.descending
                            ? undefined
                            : { index, descending: true }
                      )
                    }
                  >
                    <Icon />
                    {label}
                    {sort?.index === index && (sort.descending ? <ArrowDown /> : <ArrowUp />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          {[...groups].map(([id, members]) => {
            const hidden = collapsed.includes(id)
            return (
              <tbody key={id}>
                {group && (
                  <tr className="group-header">
                    <th colSpan={columns.length} scope="rowgroup">
                      <button
                        aria-expanded={!hidden}
                        onClick={() =>
                          setCollapsed(hidden ? collapsed.filter((key) => key !== id) : [...collapsed, id])
                        }
                      >
                        <ChevronRight />
                        <span className="truncate">
                          {group === 'Parent' ? (byId.get(id)?.title ?? 'Root task') : id}
                        </span>{' '}
                        <span>{members.length}</span>
                      </button>
                    </th>
                  </tr>
                )}
                {!hidden &&
                  members.map((task) => (
                    <tr key={task.id} onClick={() => inspect(task)}>
                      <td>
                        <button>
                          <TaskIcon task={task} />
                          <span className="truncate">{task.title}</span>
                        </button>
                      </td>
                      <td>
                        <Status task={task} />
                      </td>
                      <td>{columns[2].value(task) ?? '—'}</td>
                      <td>{task.file && <code>{task.file}</code>}</td>
                      <td>{task.dependencies.join(', ') || '—'}</td>
                    </tr>
                  ))}
              </tbody>
            )
          })}
        </table>
      </div>
      <p role="status" className="hint py-3">
        {rows.length ? rows.length + (rows.length === 1 ? ' task' : ' tasks') : 'No matching tasks'}
      </p>
    </section>
  )
}
