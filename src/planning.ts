import { isDeepStrictEqual } from 'node:util'
import { documentChild, type Contract, type Role } from './contracts.ts'
import { validateSplit } from './graph.ts'
import {
  binding,
  children,
  counts,
  descendants,
  lineage,
  log,
  minimumRemaining,
  node,
  type Run,
  type Node
} from './state.ts'

export function pause(run: Run, reason: string) {
  if (run.status === 'cancelled') return
  run.status = 'paused'
  run.reason = reason
  log(run, reason)
}
export function schedule(n: Node, role: Role, order: number) {
  n.role = role
  n.order = order
  n.status = 'ready'
  n.question = undefined
}
export function revoke(run: Run, n: Node, why: string) {
  for (const a of run.attempts) if (a.phase !== 'finished' && a.job.task.id === n.task.id) a.revoked = true
  run.history.push({
    task: n.task,
    revision: n.revision,
    outputs: n.outputs,
    proposal: n.proposal,
    reason: why
  })
  n.outputs = []
  n.candidate = undefined
}
export function correct(run: Run, n: Node, role: 'planner' | 'worker', why: string, order: number) {
  log(run, n.task.id + ' r' + n.revision + ' rejected. ' + why)
  n.feedback = why
  n.role = role
  n.retries = 0
  if (n.corrections >= run.limits.revisions) {
    n.status = 'paused'
    pause(run, 'Correction limit for ' + n.task.id + '. ' + why)
    return
  }
  revoke(run, n, why)
  n.revision++
  n.corrections++
  schedule(n, role, order)
}

export function checkProposal(run: Run, n: Node) {
  const old = descendants(run, n)
  const others = Object.values(run.nodes).filter((other) => other !== n && !old.includes(other))
  const proposed = n.proposal!
  if (proposed.some((task) => old.some((d) => d.task.id === task.id && d.parentId !== n.task.id)))
    throw Error('A nested task cannot replace its own branch')
  validateSplit(
    n.task,
    proposed,
    others.map((other) => other.task)
  )
  for (const task of proposed) {
    const previous = children(run, n).find((child) =>
      child.task.outputs.some((o) => task.outputs.some((f) => f.artifact === o.artifact))
    )
    if (previous && previous.task.id !== task.id) throw Error('Keep the owner ID ' + previous.task.id)
    if (n.task.checks.includes('document')) {
      if (!documentChild.safeParse(task).success)
        throw Error('Each child needs one Markdown output and the document check')
      continue
    }
    const supported: Partial<Record<Contract['outputs'][number]['artifact'], string[]>> = {
      'samples.json': ['samples-schema'],
      'flight.json': ['flight-schema', 'peak-matches-samples', 'first-temp-above-80'],
      'view.html': ['view'],
      'result.json': ['maximum']
    }
    const required = task.outputs.flatMap((output) => {
      const checks = supported[output.artifact]
      if (!checks) throw Error('Unsupported child output ' + output.artifact)
      return checks
    })
    if (!isDeepStrictEqual(new Set(required), new Set(task.checks)))
      throw Error('Expected checks for ' + task.id + ': ' + required.join(', '))
  }
  const size =
    others.length + 1 + proposed.length + old.filter((child) => child.parentId !== n.task.id).length
  const shortfall = minimumRemaining(run, n, proposed) - counts(run).remaining
  if (size > run.limits.nodes) return 'Node limit exceeded by ' + (size - run.limits.nodes)
  if (shortfall > 0) return 'Need ' + shortfall + ' more starts for this split'
}

export function approve(run: Run, n: Node, next: () => number) {
  const proposed = n.proposal!
  const changed = new Set<string>()
  for (const child of children(run, n)) {
    const replacement = proposed.find((t) => t.id === child.task.id)
    if (isDeepStrictEqual(replacement, child.task)) continue
    changed.add(child.task.id)
    const retainBranch = replacement && child.approved
    for (const old of retainBranch ? [child] : [child, ...descendants(run, child)]) {
      revoke(run, old, 'Replaced contract')
      if (old !== child || !replacement) delete run.nodes[old.task.id]
    }
  }
  for (const task of proposed) {
    const old = run.nodes[task.id]
    if (!old || changed.has(task.id)) {
      const fresh = node(task, next(), n.task.id)
      if (old) {
        fresh.revision = old.revision + 1
        fresh.corrections = old.corrections
        fresh.proposal = old.proposal
      }
      run.nodes[task.id] = fresh
    }
  }
  n.approved = true
  n.status = 'assembling'
  n.role = undefined
  log(run, n.task.id + ' r' + n.revision + ' approved. ' + proposed.map((t) => t.id).join(', '))
  invalidateConsumers(run, changed, next)
}

function invalidateConsumers(run: Run, changed: Set<string>, next: () => number) {
  for (const id of changed) {
    for (const consumer of Object.values(run.nodes)) {
      if (changed.has(consumer.task.id) || !consumer.task.inputs.some((i) => i.from === id)) continue
      changed.add(consumer.task.id)
      revoke(run, consumer, 'Input version changed')
      consumer.revision++
      consumer.approved = undefined
      schedule(consumer, 'grader', next())
    }
  }
}

export function reopen(run: Run, ids: string[], why: string, next: () => number) {
  const paths = ids.map((id) => lineage(run, run.nodes[id]))
  const owner = paths[0].filter((n) => paths.every((path) => path.includes(n)) && n.approved).at(-1)
  if (!owner) throw Error('No shared approved split')
  for (const n of lineage(run, owner)) {
    revoke(run, n, why)
    n.status = 'assembling'
  }
  owner.approved = false
  for (const n of descendants(run, owner)) {
    if (['opening', 'queued', 'running'].includes(n.status)) {
      revoke(run, n, why)
      schedule(n, n.role!, next())
    }
  }
  correct(run, owner, 'planner', why, next())
}

export function ready(run: Run, n: Node) {
  if (n.status !== 'ready' && n.status !== 'waiting for input') return false
  if (
    lineage(run, n)
      .slice(0, -1)
      .some((parent) => !parent.approved)
  )
    return false
  if (n.role === 'worker' && !binding(run, n).ready) {
    if (n.status !== 'waiting for input') log(run, n.task.id + ' waiting for input')
    n.status = 'waiting for input'
    return false
  }
  return true
}
