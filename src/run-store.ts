import type { PrismaClient } from '@prisma/client'
import { runSchema, type Run, type snapshot } from './state.ts'
import type { Storage } from './coordinator.ts'

type Snapshot = ReturnType<typeof snapshot>
export function storage(db: PrismaClient, live: boolean, project: (run: Run) => Snapshot): Storage {
  const phases = new Map<string, string>()
  return {
    async load() {
      const records = await db.run.findMany({ where: { live }, select: { state: true } })
      return records.map((row) => runSchema.parse(row.state))
    },
    async save(run) {
      const { id, owner, revision } = run
      const { events, ...frame } = project(run)
      const state = run
      const changed = run.attempts.filter((a) => phases.get(a.job.title) !== a.phase)
      await db.$transaction([
        db.run.upsert({
          where: { id },
          create: { id, live, ownerId: owner, revision, state },
          update: { revision, state }
        }),
        db.frame.upsert({
          where: { runId_revision: { runId: id, revision } },
          create: { runId: id, revision, time: new Date(events.at(-1)!.time), snapshot: frame },
          update: {}
        }),
        ...changed.map(({ job, sessionId, phase }) => {
          const data = { sessionId, status: phase }
          return db.attempt.upsert({
            where: { title: job.title },
            create: {
              title: job.title,
              runId: id,
              nodeId: job.task.id,
              role: job.role,
              provider: run.model ? 'xai' : 'sdk',
              job,
              ...data
            },
            update: data
          })
        })
      ])
      for (const a of changed) phases.set(a.job.title, a.phase)
    }
  }
}

export async function replay(db: PrismaClient, ownerId: string, id: string) {
  const run = await db.run.findFirst({
    where: { ownerId, id },
    select: { frames: { orderBy: { revision: 'asc' }, select: { snapshot: true, time: true } } }
  })
  return run?.frames.map((frame) => ({ time: frame.time.getTime(), snapshot: frame.snapshot }))
}
