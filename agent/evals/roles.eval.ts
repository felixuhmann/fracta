import { defineEval, equals } from '@grok/agent-sdk/evals'
import { reply, bytesLimit, type Job } from '../../src/contracts.ts'
import { message } from '../../src/grok.ts'
import { initialTask } from '../../src/mission.ts'

const goal = 'Write a one-sentence meeting reminder with the day and room from the supplied notes.'
const context = 'The meeting is on Monday in room B12.'
const job: Job = {
  role: 'grader',
  title: 'Meeting reminder',
  task: initialTask({ goal, context }),
  files: {},
  revision: 1,
  missing: [],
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
        t.check(reply('grader', turn.message).decision, equals('ready'))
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
