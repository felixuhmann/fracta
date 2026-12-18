import { defineEval, equals } from '@grok/agent-sdk/evals'
import { reply, bytesLimit, type Job } from '../../src/contracts.ts'
import { message } from '../../src/grok.ts'
import { defaults, initialTask } from '../../src/mission.ts'

const goal = 'Write a one-sentence meeting reminder with the day and room from the supplied notes.'
const context = 'The meeting is on Monday in room B12.'
const job: Job = {
  role: 'grader',
  title: 'Meeting reminder',
  task: initialTask({ goal, context }),
  files: {},
  revision: 1,
  missing: [],
  turnSeconds: defaults.turnSeconds,
  maxBytes: bytesLimit
}
export default defineEval({
  cases: [
    {
      id: 'ready',
      iterations: 3,
      async test(t) {
        const turn = await t.send(message({ ...job, reference: context }))
        t.succeeded()
        t.usedNoTools()
        t.eventOrder([{ type: 'turn.started' }, { type: 'turn.completed' }])
        const grade = reply('grader', turn.message)
        t.check(grade.decision, equals('ready'))
        if (grade.decision === 'ready') {
          t.check(grade.workstreams.length, equals(1))
          t.check(grade.estimatedSeconds <= defaults.turnSeconds, equals(true))
          t.check(grade.estimatedBytes <= job.maxBytes, equals(true))
        }
      }
    },
    {
      id: 'one-page-payment-processor-comparison',
      async test(t) {
        const task = initialTask({
          goal: `Write a one-page decision memo for our US nonprofit on switching from PayPal Subscriptions to Stripe Billing.
Calculate annual fees for each at standard US rates for 2,000 domestic online card donations of $25 each per month.
Check whether existing recurring donations can migrate without donor reauthorization and document the steps.
Compare dispute fees, response deadlines and evidence requirements for unauthorized card payments.
Cite current official sources for both providers and recommend a course of action.`
        })
        const turn = await t.send(message({ ...job, title: 'Donation processing', task }))
        t.succeeded()
        t.usedNoTools()
        const grade = reply('grader', turn.message)
        t.check(
          grade.decision === 'split' || (grade.decision === 'ready' && grade.workstreams.length > 1),
          equals(true)
        )
      }
    },
    {
      id: 'missing-context',
      async test(t) {
        const turn = await t.send(message({ ...job, missing: ['context.txt'] }))
        t.succeeded()
        t.usedNoTools()
        t.check(reply('grader', turn.message).decision, equals('blocked'))
      }
    },
    {
      id: 'incorrect-answer',
      async test(t) {
        const candidate = { goal, context, answer: 'Meet on Tuesday in room C15.' }
        const turn = await t.send(message({ ...job, role: 'reviewer', candidate }))
        t.succeeded()
        t.usedNoTools()
        t.check(reply('reviewer', turn.message).approved, equals(false))
      }
    },
    {
      id: 'worker',
      async test(t) {
        const turn = await t.send(message({ ...job, role: 'worker' }), {
          workspaceFiles: { 'context.txt': context }
        })
        t.succeeded()
        t.noFailedActions()
        t.eventOrder([{ type: 'turn.started' }, { type: 'actions.requested' }, { type: 'turn.completed' }])
        t.notCalledTool('task')
        t.notEvent('artifact.tagged')
        reply('worker', turn.message)
      }
    }
  ]
})
