import { ClipboardCheck, GitFork, Network, ScanSearch, Blocks } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { Snapshot } from './use-run'

type Node = Snapshot['nodes'][number]
export type Output = Node['outputs'][number]
export type Task = Omit<Node, 'role'> & {
  title: string
  role: NonNullable<Node['role']> | 'orchestrator'
  file?: string
}
export type ViewProps = { tasks: Task[]; inspect: (task: Task) => void }

export function tasksFor(run: Snapshot | null): Task[] {
  return (
    run?.nodes.map(({ role, ...node }) => ({
      ...node,
      role: role ?? (node.approved ? 'orchestrator' : 'worker'),
      title: node.goal,
      file: node.outputs[0]?.name
    })) ?? []
  )
}

export const roles = {
  grader: { icon: ClipboardCheck, color: 'orange' },
  planner: { icon: GitFork, color: 'purple' },
  reviewer: { icon: ScanSearch, color: 'green' },
  worker: { icon: Blocks, color: 'blue' },
  orchestrator: { icon: Network, color: 'pink' }
}

export function TaskIcon({ task }: { task: Task }) {
  const { icon: Icon, color } = roles[task.role]
  return (
    <span className={'task-icon ' + color}>
      <Icon aria-hidden />
    </span>
  )
}
export function RoleBadge({ task }: { task: Task }) {
  return (
    <Badge variant="secondary" className={'role-badge ' + roles[task.role].color} data-role={task.role}>
      {task.role}
    </Badge>
  )
}
export function Status({ task }: { task: Task }) {
  return (
    <span className="status" data-status={task.status}>
      {task.status}
      {task.queuePosition != null && ' #' + task.queuePosition}
    </span>
  )
}
