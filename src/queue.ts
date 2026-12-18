import { randomUUID } from 'node:crypto'
import type { Outcome, OutputProgress, Session } from './contracts.ts'

const interrupted: Outcome = { status: 'cancelled', text: '', files: {} }

export class TurnQueue {
  private active = 0
  private pending: Array<{ limit: number; start: () => void }> = []
  private drain() {
    while (this.pending.length && this.active < this.pending[0].limit) {
      this.active++
      this.pending.shift()!.start()
    }
  }
  submit(
    limit: number,
    execute: (signal: AbortSignal, progress: OutputProgress) => Promise<Outcome>
  ): Session {
    const id = 'local-' + randomUUID()
    const controller = new AbortController()
    const ready = Promise.withResolvers<void>()
    let admitted = false
    const entry = {
      limit,
      start: () => {
        admitted = true
        ready.resolve()
      }
    }

    return {
      id,
      wait: async (index, emit) => {
        if (controller.signal.aborted) return interrupted
        const queued = this.active >= limit || this.pending.length > 0
        this.pending.push(entry)
        this.drain()
        if (queued) await emit({ index: index++, type: 'queued', turnId: id })
        await ready.promise
        if (!admitted) return interrupted
        try {
          if (controller.signal.aborted) return interrupted
          await emit({ index: index++, type: 'started', turnId: id })
          if (controller.signal.aborted) return interrupted
          return await execute(controller.signal, (activity) => emit({ ...activity, index: index++ }))
        } catch {
          return { status: 'failed', text: '', files: {} }
        } finally {
          this.active--
          this.drain()
        }
      },
      stop: async () => {
        controller.abort()
        const position = this.pending.indexOf(entry)
        if (position >= 0) {
          this.pending.splice(position, 1)
          ready.resolve()
          this.drain()
        }
      }
    }
  }
}
