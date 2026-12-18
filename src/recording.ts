import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { Driver, Session, Job } from './contracts.ts'
export function recordingDriver(db: PrismaClient, driver: Driver): Driver {
  function record(job: Job, session: Session): Session {
    return {
      id: session.id,
      stop: () => session.stop(),
      async wait(start, emit) {
        const outcome = await session.wait(start, emit)
        await db.attempt.update({ where: { title: job.title }, data: { outcome } })
        return outcome
      }
    }
  }
  return {
    open: async (job, admission) => record(job, await driver.open(job, admission)),
    async recover(job, id, admission) {
      const session = await driver.recover(job, id, admission)
      return session && record(job, session)
    },
    publish: (output) => driver.publish(output)
  }
}

export function providerRecorder(db: PrismaClient) {
  return async (title: string, field: 'request' | 'response', body: unknown) => {
    await db.attempt.update({ where: { title }, data: { [field]: z.json().parse(body) } })
  }
}
