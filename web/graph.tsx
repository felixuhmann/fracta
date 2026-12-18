import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { select } from 'd3-selection'
import { zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import { Maximize2, Minimize2, Minus, Plus, RotateCcw, Scan, Workflow } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Status, TaskIcon, type ViewProps } from './tasks'
import { enter, layout } from './layout'

const height = 68
type Frame = ReturnType<typeof enter>
type Positions = ReturnType<typeof layout>

function useMotion(positions: Positions, replay: number) {
  const [points, setPoints] = useState(new Map<string, Frame>())
  const previous = useRef(points)
  useLayoutEffect(() => {
    previous.current = new Map()
  }, [replay])
  useLayoutEffect(() => {
    const start = performance.now()
    const from = previous.current
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let frame: number
    function tick(now: number) {
      const next = new Map<string, Frame>()
      let moving = false
      for (const [id, target] of positions) {
        const prior = from.get(id)
        const delay = prior || from.size ? 0 : target.depth * 240
        const t = reduced.matches ? 1 : Math.max(0, (now - start - delay) / (prior ? 370 : 950))
        if (t < 1) moving = true
        if (prior) {
          const k = Math.max(0, 1 - t) ** 3
          next.set(id, {
            x: target.x + (prior.x - target.x) * k,
            y: target.y + (prior.y - target.y) * k,
            scale: 1 + (prior.scale - 1) * k,
            opacity: 1 + (prior.opacity - 1) * k
          })
        } else {
          const parent = target.parentId && positions.get(target.parentId)
          next.set(id, enter(parent || target, target, t))
        }
      }
      previous.current = next
      setPoints(next)
      if (moving) frame = requestAnimationFrame(tick)
    }
    tick(start)
    return () => cancelAnimationFrame(frame)
  }, [positions, replay])
  return points
}

export function Graph({ tasks, inspect }: ViewProps) {
  const stage = useRef<HTMLDivElement>(null)
  const behavior = useRef<ZoomBehavior<HTMLDivElement, unknown>>(null)
  const [camera, setCamera] = useState(zoomIdentity)
  const [expanded, setExpanded] = useState(false)
  const [replay, setReplay] = useState(0)
  const [fit, setFit] = useState(0)
  const [compact, setCompact] = useState(() => innerWidth <= 640)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 640))
    observer.observe(stage.current!)
    return () => observer.disconnect()
  }, [])
  const width = compact ? 134 : 206
  const structure = tasks.map((t) => t.id + ':' + (t.parentId ?? '')).join(',')
  const positions = useMemo(
    () => layout(tasks, compact ? 148 : 262, compact ? 114 : 134),
    [structure, compact]
  )
  const points = useMotion(positions, replay)
  const parents = useMemo(() => new Set(tasks.map((t) => t.parentId)), [tasks])
  useLayoutEffect(() => {
    const node = stage.current!
    const control = zoom<HTMLDivElement, unknown>()
      .filter(
        (e) =>
          !e.button &&
          (!e.ctrlKey || e.type === 'wheel') &&
          !e.target.closest('button') &&
          (e.type !== 'wheel' || e.ctrlKey || expanded)
      )
      .scaleExtent([0.025, 3])
      .on('zoom', (event) => setCamera(event.transform))
    behavior.current = control
    select(node).call(control).on('dblclick.zoom', null)
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role=dialog]')) setExpanded(false)
    }
    window.addEventListener('keydown', escape)
    return () => {
      select(node).on('.zoom', null)
      window.removeEventListener('keydown', escape)
    }
  }, [expanded])
  useLayoutEffect(() => {
    const node = stage.current!
    function center() {
      if (!positions.size) return
      const all = [...positions.values()]
      const min = Math.min(...all.map((p) => p.x))
      const max = Math.max(...all.map((p) => p.x))
      const bottom = Math.max(...all.map((p) => p.y))
      const w = node.clientWidth,
        h = node.clientHeight
      const scale = Math.min(
        expanded ? 1.4 : 1,
        (w - (compact ? 18 : 36)) / (max - min + width),
        (h - 104) / (bottom + height)
      )
      select(node).call(
        behavior.current!.transform,
        zoomIdentity
          .translate(w / 2, h / 2)
          .scale(Math.max(0.025, scale))
          .translate(-(min + max) / 2, -bottom / 2)
      )
    }
    const observer = new ResizeObserver(center)
    observer.observe(node)
    center()
    return () => observer.disconnect()
  }, [positions, expanded, fit, compact, width])
  const scaleBy = (k: number) => select(stage.current!).call(behavior.current!.scaleBy, k)
  return (
    <section
      aria-label="Task graph"
      className={'graph' + (expanded ? ' expanded' : '') + (compact ? ' compact' : '')}
    >
      <div
        className="stage"
        ref={stage}
        tabIndex={0}
        aria-label="Pan with arrow keys or drag. Use plus and minus to zoom."
        onKeyDown={(e) => {
          const pan: Record<string, number[]> = {
            ArrowLeft: [40, 0],
            ArrowRight: [-40, 0],
            ArrowUp: [0, 40],
            ArrowDown: [0, -40]
          }
          if (pan[e.key]) {
            e.preventDefault()
            const [x, y] = pan[e.key]
            select(stage.current!).call(behavior.current!.translateBy, x / camera.k, y / camera.k)
          }
          if (e.key === '+' || e.key === '=') scaleBy(1.2)
          if (e.key === '-') scaleBy(1 / 1.2)
        }}
      >
        <div
          className="world"
          style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.k})` }}
        >
          <svg width="1" height="1" className="absolute overflow-visible" aria-hidden="true">
            {tasks.map(({ id, parentId }, i) => {
              const a = parentId && points.get(parentId),
                b = points.get(id)
              if (!a || !b) return null
              const y1 = a.y + (height / 2) * a.scale,
                y2 = b.y - (height / 2) * b.scale
              const d = `M${a.x},${y1} C${a.x},${y1 + 46} ${b.x},${y2 - 46} ${b.x},${y2}`
              return (
                <g key={id} opacity={b.opacity}>
                  <path d={d} fill="none" stroke="var(--edge)" strokeWidth="1.6" />
                  <circle r="2.5" className="pulse">
                    <animateMotion path={d} dur="3s" begin={-i * 0.7 + 's'} repeatCount="indefinite" />
                  </circle>
                </g>
              )
            })}
          </svg>
          {tasks.map((task) => {
            const point = points.get(task.id)
            if (!point) return null
            return (
              <button
                key={task.id}
                className="task"
                data-child={!!task.parentId}
                data-branch={parents.has(task.id)}
                style={{
                  width,
                  height,
                  opacity: point.opacity,
                  transform: `translate(${point.x - width / 2}px,${point.y - height / 2}px) scale(${point.scale})`
                }}
                onClick={() => inspect(task)}
                title={task.title}
              >
                <TaskIcon task={task} />
                <span className="min-w-0">
                  <strong className="block truncate">{task.title}</strong>
                  {task.node ? <Status task={task} /> : <code>{task.file}</code>}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      <span className="graph-info">
        <Workflow />
        {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
      </span>
      <div className="graph-actions">
        <Button
          variant="ghost"
          size="icon"
          className="replay"
          aria-label="Replay animation"
          title="Replay animation"
          onClick={() => setReplay((n) => n + 1)}
        >
          <RotateCcw />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={expanded ? 'Exit full screen' : 'Full screen'}
          title={expanded ? 'Exit full screen' : 'Full screen'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Button>
      </div>
      <div className="zoom-controls">
        <Button variant="ghost" size="icon" aria-label="Zoom out" onClick={() => scaleBy(1 / 1.2)}>
          <Minus />
        </Button>
        <button className="text-xs tabular-nums" title="Reset zoom" onClick={() => scaleBy(1 / camera.k)}>
          {Math.round(camera.k * 100)}%
        </button>
        <Button variant="ghost" size="icon" aria-label="Zoom in" onClick={() => scaleBy(1.2)}>
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Fit tree"
          title="Fit tree"
          onClick={() => setFit((n) => n + 1)}
        >
          <Scan />
        </Button>
      </div>
    </section>
  )
}
