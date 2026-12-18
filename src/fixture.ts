import { TurnQueue } from './queue.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Driver, Files, Job, Outcome, Session, Admission } from './contracts.ts'
import { dashboardPlan, telemetryPlan } from './mission.ts'
import { assemble, flight, parseCsv, view } from './delivery.ts'

function work(job: Job): Files {
  const files = job.files
  switch (job.task.outputs[0].artifact) {
    case 'samples.json':
      return { 'samples.json': JSON.stringify(parseCsv(files['flight.csv']!)) }
    case 'flight.json':
      return {
        'flight.json': JSON.stringify(
          flight(files['samples.json'] ? JSON.parse(files['samples.json']) : parseCsv(files['flight.csv']!))
        )
      }
    case 'view.html':
      return { 'view.html': view }
    case 'index.html':
      return { 'index.html': assemble(view, JSON.stringify(flight(parseCsv(files['flight.csv']!)))) }
    case 'result.json':
      return { 'result.json': JSON.stringify({ maximum: Math.max(...JSON.parse(files['numbers.json']!)) }) }
    default:
      throw Error('Unknown worker contract')
  }
}

export function simulate(job: Job): Outcome {
  const done = (value: unknown, files: Files = {}): Outcome => ({
    status: 'completed',
    text: JSON.stringify(value),
    files
  })
  switch (job.role) {
    case 'grader': {
      if (job.missing.length)
        return done({
          decision: 'blocked',
          question: 'Supply ' + job.missing.join(', '),
          evidence: 'The source is missing.'
        })
      const output = job.task.outputs[0].artifact
      if (output === 'index.html')
        return done({
          decision: 'split',
          evidence: 'Separate telemetry analysis and offline rendering so each can be checked independently.'
        })
      if (output === 'flight.json' && job.task.inputs[0].artifact === 'flight.csv')
        return done({ decision: 'split', evidence: 'Validate the rows before computing the peak and alert.' })
      return done({
        decision: 'ready',
        evidence:
          'One transform produces ' +
          output +
          ' with known inputs and checks for ' +
          job.task.checks.join(', ') +
          '.',
        estimatedBytes: output === 'result.json' ? 32 : 4096
      })
    }
    case 'planner':
      return done({
        children: job.task.id === 'root' ? dashboardPlan(!job.feedback) : telemetryPlan(),
        coverage: 'Each result has an owner and an independent check.'
      })
    case 'reviewer':
      return done({
        approved: true,
        evidence: 'The producer and consumer schemas, seconds and parent checks agree.'
      })
    case 'worker':
      return done({ report: 'Wrote ' + job.task.outputs[0].artifact }, work(job))
  }
}

export class FixtureDriver implements Driver {
  private queue = new TurnQueue()
  constructor(
    private delay = 350,
    private respond: (job: Job) => Outcome = simulate
  ) {}
  async open(job: Job, admission?: Admission): Promise<Session> {
    return this.queue.submit(admission?.running ?? 2, async () => {
      await sleep(this.delay)
      return this.respond(job)
    })
  }
  async recover(job: Job, id?: string): Promise<Session> {
    return { id: id ?? 'local-' + job.title, stop: async () => {}, wait: async () => this.respond(job) }
  }
  async publish() {}
}
