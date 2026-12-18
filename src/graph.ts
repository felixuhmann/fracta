import { Graph, alg } from '@dagrejs/graphlib'
import { responses, type Contract } from './contracts.ts'

type File = Contract['outputs'][number]
type Name = File['artifact']

function match(expected: File, actual: File | undefined, edge: string) {
  if (!actual) throw Error(`Unresolved ${expected.artifact} on ${edge}`)
  if (expected.schema !== actual.schema || expected.timeUnit !== actual.timeUnit)
    throw Error(
      `${edge} ${expected.artifact} schema/unit mismatch: expected ${expected.schema}/${expected.timeUnit}, got ${actual.schema}/${actual.timeUnit}`
    )
}

function goal(task: Contract) {
  return task.goal
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .trim()
}

export function validateSplit(parent: Contract, children: Contract[], others: Contract[]): void {
  const proposed = responses.planner.shape.children.parse(children)
  const active = new Map([...others, parent].map((task) => [task.id, task]))
  const goals = new Set([goal(parent)])
  const owners = new Map<Name, Contract>()
  const inherited = new Map(parent.inputs.map((input) => [input.artifact, input]))
  const exported = new Set(parent.outputs.map((file) => file.artifact))
  const occupied = new Set(others.flatMap((task) => task.outputs.map((file) => file.artifact)))

  for (const child of proposed) {
    if (active.has(child.id)) throw Error(`Duplicate task ID ${child.id}`)
    active.set(child.id, child)
    if (goals.has(goal(child))) throw Error(`${child.id} restates the parent or a sibling goal`)
    goals.add(goal(child))
    for (const { artifact } of child.outputs) {
      if (
        owners.has(artifact) ||
        inherited.has(artifact) ||
        (occupied.has(artifact) && !exported.has(artifact))
      )
        throw Error(`Duplicate owner for ${artifact} at ${child.id}`)
      owners.set(artifact, child)
    }
  }

  const publication: Contract[] = []
  for (const file of parent.outputs) {
    const owner = owners.get(file.artifact)
    if (!owner) throw Error(`Missing child output ${file.artifact} for ${parent.id}`)
    match(
      file,
      owner.outputs.find((out) => out.artifact === file.artifact),
      owner.id
    )
    publication.push(owner)
  }
  const waits = new Graph()
  for (const task of active.values()) {
    const child = proposed.includes(task)
    waits.setNode(task.id)
    if (task === parent) for (const owner of publication) waits.setEdge(task.id, owner.id)
    const inputs = new Set<Name>()
    for (const input of task.inputs) {
      const { artifact, from } = input
      if (inputs.has(artifact)) throw Error(`Duplicate input ${artifact} at ${task.id}`)
      inputs.add(artifact)
      if (child) {
        if (from === task.id || from === parent.id) throw Error(`Cycle through ${from} at ${task.id}`)
        if (owners.get(artifact)?.id !== from) {
          const original = inherited.get(artifact)
          if (original?.from !== from)
            throw Error(`Unresolved input at ${task.id}: cannot inherit ${artifact} from ${from}`)
          match(original, input, task.id)
        }
      }
      if (from === 'source') continue
      const producer = active.get(from)
      if (!producer) throw Error(`Unresolved producer ${from} for ${task.id}`)
      if (!child && proposed.includes(producer))
        throw Error(`${task.id} must use the export from ${parent.id}, not ${from}`)
      match(
        input,
        producer.outputs.find((file) => file.artifact === artifact),
        `${from} -> ${task.id}`
      )
      waits.setEdge(task.id, producer.id)
    }
  }
  const [cycle] = alg.findCycles(waits)
  if (cycle) throw Error('Dependency cycle at ' + cycle.join(', '))
  const required = new Set(alg.preorder(waits, parent.id))
  const unrelated = proposed.find((child) => !required.has(child.id))
  if (unrelated) throw Error(`${unrelated.id} is unrelated to the outputs of ${parent.id}`)
}
