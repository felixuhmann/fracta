import { stratify, tree } from 'd3-hierarchy'

type Task = { id: string; parentId?: string }
type Point = { x: number; y: number }

export function layout(nodes: Task[], dx: number, dy: number) {
  const positions = new Map<string, Point & { depth: number; parentId?: string; stacked?: boolean }>()
  if (!nodes.length) return positions

  const root = stratify<Task>()(nodes)
  if (root.height === 2 && root.leaves().length > 20) {
    positions.set(root.data.id, { x: 0, y: 0, depth: 0 })
    const branches = root.children!
    branches.forEach(({ data, children }, column) => {
      const x = (column - (branches.length - 1) / 2) * (dx + 24)
      positions.set(data.id, { x, y: dy, depth: 1, parentId: data.parentId })
      children?.forEach(({ data: task }, row) => {
        positions.set(task.id, { x: x + 24, y: (row + 2) * dy, depth: 2, stacked: true, parentId: data.id })
      })
    })
    return positions
  }
  const tidy = tree<Task>()
    .nodeSize([dx, dy])
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.125))

  for (const { data, x, y, depth } of tidy(root)) {
    positions.set(data.id, { x, y, depth, parentId: data.parentId })
  }
  return positions
}

export function enter(from: Point, to: Point, t: number) {
  if (t <= 0) return { x: from.x, y: from.y, scale: 0.25, opacity: 0 }
  if (t >= 1) return { x: to.x, y: to.y, scale: 1, opacity: 1 }

  const dx = to.x - from.x
  const dy = to.y - from.y
  const remaining = (1 - t) ** 3

  const maxReach = 200
  const reach = maxReach / Math.max(maxReach, Math.hypot(dx, dy))
  const orbit = 2.3 * reach * t * remaining
  const angle = 3.25 * Math.PI * t
  const back = remaining + orbit * Math.sin(angle)
  const side = orbit * Math.cos(angle)

  return {
    x: to.x - dx * back + dy * side,
    y: to.y - dy * back - dx * side,
    scale: 1 - 0.75 * remaining,
    opacity: 1 - remaining ** 2
  }
}
