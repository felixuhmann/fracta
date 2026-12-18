import {
  Activity,
  ChartNoAxesColumn,
  FileCode2,
  LayoutDashboard,
  Monitor,
  Network,
  TrendingUp,
  type LucideIcon
} from 'lucide-react'
import type { Example, Snapshot } from './use-run'

type Node = Snapshot['nodes'][number]
export type Output = Node['outputs'][number]
export type Task = Pick<Node, 'id' | 'goal' | 'dependencies' | 'outputs'> & {
  parentId?: string
  title: string
  file?: string
  status: Node['status'] | 'planned'
  node?: Node
}

export const examples = {
  mission: {
    title: 'Mission control',
    goal: 'Build an offline mission control dashboard from this flight log. Plot altitude over time, show peak altitude and mark the first temperature above 80 °C.',
    source:
      'seconds,altitude_m,temp_c\n0,0,22\n5,320,41\n10,870,65\n15,1420,80\n20,1860,84\n25,1530,77\n30,980,63',
    label: 'Flight log (CSV)'
  },
  numbers: {
    title: 'Maximum',
    goal: 'Find the maximum of these numbers.',
    source: '7, 42, 16',
    label: 'Numbers (comma separated)'
  }
}

const plans: Record<keyof typeof examples, Omit<Task, 'outputs' | 'status'>[]> = {
  mission: [
    {
      id: 'root',
      title: 'Mission dashboard',
      goal: examples.mission.goal,
      file: 'index.html',
      dependencies: ['flight.csv', 'fixture.json']
    },
    {
      id: 'telemetry',
      parentId: 'root',
      title: 'Telemetry',
      goal: 'Validate the log and publish flight metrics.',
      file: 'flight.json',
      dependencies: ['flight.csv']
    },
    {
      id: 'display',
      parentId: 'root',
      title: 'Display',
      goal: 'Prepare the offline chart using the agreed flight schema.',
      file: 'view.html',
      dependencies: ['fixture.json', 'telemetry']
    },
    {
      id: 'parse',
      parentId: 'telemetry',
      title: 'Parse flight log',
      goal: 'Parse and validate every flight log row.',
      file: 'samples.json',
      dependencies: ['flight.csv']
    },
    {
      id: 'analyze',
      parentId: 'telemetry',
      title: 'Analyze samples',
      goal: 'Compute peak altitude and the first reading above 80 °C.',
      file: 'flight.json',
      dependencies: ['parse']
    }
  ],
  numbers: [
    {
      id: 'root',
      title: 'Maximum',
      goal: examples.numbers.goal,
      file: 'result.json',
      dependencies: ['numbers.json']
    }
  ]
}

export function tasksFor(example: Example, run: Snapshot | null): Task[] {
  const plan = example ? plans[example] : []
  if (!run) return plan.map((item) => ({ ...item, status: 'planned', outputs: [] }))
  return run.nodes.map((node) => ({
    ...node,
    node,
    title: plan.find((item) => item.id === node.id)?.title ?? node.goal,
    file: node.outputs[0]?.name
  }))
}

const icons: Record<string, [LucideIcon, string]> = {
  root: [LayoutDashboard, 'blue'],
  telemetry: [Activity, 'green'],
  display: [Monitor, 'purple'],
  parse: [FileCode2, 'orange'],
  analyze: [ChartNoAxesColumn, 'pink'],
  numbers: [TrendingUp, 'green']
}
export function TaskIcon({ task }: { task: Task }) {
  const [Icon, color] = icons[task.file === 'result.json' ? 'numbers' : task.id] ?? [Network, 'blue']
  return (
    <span className={'task-icon ' + color}>
      <Icon />
    </span>
  )
}
export function Status({ task }: { task: Task }) {
  return (
    <span className="status" data-status={task.status}>
      {task.status}
      {task.node?.queuePosition != null && ' #' + task.node.queuePosition}
    </span>
  )
}
export type ViewProps = { tasks: Task[]; inspect: (task: Task) => void }
