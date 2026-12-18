import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  columnFilteringFeature,
  columnGroupingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createExpandedRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFn_equals,
  filterFn_includesString,
  flexRender,
  globalFilteringFeature,
  rowExpandingFeature,
  rowSortingFeature,
  sortFn_text,
  tableFeatures,
  useTable
} from '@tanstack/react-table'
import { useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  CircleDashed,
  File,
  Filter,
  Group,
  ListTree,
  Search,
  Type,
  UserRound,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { RoleBadge, Status, TaskIcon, type Task, type ViewProps } from './tasks'

const features = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  columnVisibilityFeature,
  columnGroupingFeature,
  rowExpandingFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  sortedRowModel: createSortedRowModel()
})
const column = createColumnHelper<typeof features, Task>()

function taskColumns(tasks: Task[]) {
  const titles = new Map(tasks.map((task) => [task.id, task.title]))
  return column.columns([
    column.accessor('title', {
      id: 'Task',
      header: () => <Type />,
      cell: ({ row }) => (
        <Button variant="ghost" size="inline">
          <TaskIcon task={row.original} />
          <span className="truncate">{row.original.title}</span>
        </Button>
      )
    }),
    column.accessor('status', {
      id: 'Status',
      header: () => <CircleDashed />,
      filterFn: filterFn_equals,
      cell: ({ row }) => <Status task={row.original} />
    }),
    column.accessor('role', {
      id: 'Role',
      header: () => <UserRound />,
      cell: ({ row }) => <RoleBadge task={row.original} />
    }),
    column.accessor((task) => titles.get(task.parentId ?? ''), {
      id: 'Parent',
      header: () => <ListTree />,
      getGroupingValue: (task) => task.parentId ?? '',
      cell: ({ getValue }) => getValue() ?? '—'
    }),
    column.accessor('file', {
      id: 'Output',
      header: () => <File />,
      cell: ({ getValue }) => getValue() && <code>{getValue()}</code>
    }),
    column.accessor((task) => task.dependencies.join(', '), {
      id: 'Depends on',
      header: () => <ListTree />,
      cell: ({ getValue }) => getValue() || '—'
    }),
    column.accessor((task) => [task.id, task.goal].join(' '), { id: 'details' })
  ])
}

export function Database({ tasks, inspect }: ViewProps) {
  const [query, setQuery] = useState('')
  const columns = useMemo(() => taskColumns(tasks), [tasks])
  const table = useTable({
    features,
    columns,
    data: tasks,
    getRowId: (task) => task.id,
    initialState: { expanded: true, columnVisibility: { details: false } },
    state: { globalFilter: query.trim() },
    globalFilterFn: filterFn_includesString,
    defaultColumn: { sortFn: sortFn_text },
    sortDescFirst: false,
    enableMultiSort: false,
    groupedColumnMode: false,
    autoResetExpanded: false
  })
  const statuses = new Set(tasks.map((task) => task.status))
  const statusColumn = table.getColumn('Status')!
  const filter = statusColumn.getFilterValue()
  const status = typeof filter === 'string' ? filter : ''
  const group = table.state.grouping[0] ?? ''
  const headers = table.getLeafHeaders()
  const count = table.getFilteredRowModel().rows.length
  return (
    <section className="database" aria-label="Task database">
      <div className="flex items-center gap-2 py-3">
        <Label className="table-search">
          <Search />
          <Input
            type="search"
            placeholder="Search tasks"
            aria-label="Search table"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              <Filter />
              {status || 'Filter'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="menu">
            <DropdownMenuLabel>Filter by status</DropdownMenuLabel>
            {['', ...statuses].map((s) => (
              <DropdownMenuItem key={s} onSelect={() => statusColumn.setFilterValue(s)}>
                {s || 'All statuses'}
                {s === status && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              <Group />
              {group || 'Group'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="menu">
            <DropdownMenuLabel>Group by</DropdownMenuLabel>
            {['', 'Parent', 'Status', 'Role'].map((s) => (
              <DropdownMenuItem
                key={s}
                onSelect={() => {
                  table.setGrouping(s ? [s] : [])
                  table.resetExpanded()
                }}
              >
                {s || 'None'}
                {s === group && <Check />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {(query || table.state.sorting.length > 0 || status) && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Clear filters and sorting"
            onClick={() => {
              table.resetColumnFilters()
              setQuery('')
              table.resetSorting()
            }}
          >
            <X />
          </Button>
        )}
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            {headers.map((header) => {
              const sort = header.column.getIsSorted()
              return (
                <TableHead
                  key={header.id}
                  aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none'}
                >
                  <Button variant="ghost" size="inline" onClick={header.column.getToggleSortingHandler()}>
                    <table.FlexRender header={header} />
                    {header.column.id}
                    {sort && (sort === 'desc' ? <ArrowDown /> : <ArrowUp />)}
                  </Button>
                </TableHead>
              )
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) =>
            row.getIsGrouped() ? (
              <TableRow key={row.id} className="group-header">
                <TableHead colSpan={headers.length}>
                  <Button
                    variant="ghost"
                    size="inline"
                    aria-expanded={row.getIsExpanded()}
                    onClick={row.getToggleExpandedHandler()}
                  >
                    <ChevronRight />
                    <span className="truncate">{row.getValue<string>(group) ?? 'Root task'}</span>{' '}
                    <span>{row.subRows.length}</span>
                  </Button>
                </TableHead>
              </TableRow>
            ) : (
              <TableRow key={row.id} onClick={() => inspect(row.original)}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            )
          )}
        </TableBody>
      </Table>
      <output className="hint block py-3">
        {count ? count + (count === 1 ? ' task' : ' tasks') : 'No matching tasks'}
      </output>
    </section>
  )
}
