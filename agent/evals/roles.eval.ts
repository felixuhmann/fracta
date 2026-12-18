import { defineEval, equals } from '@grok/agent-sdk/evals'
import { reply, bytesLimit, type Job } from '../../src/contracts.ts'
import { message } from '../../src/grok.ts'
import { dashboardPlan, initialTask } from '../../src/mission.ts'

const job: Job = {
  role: 'grader',
  title: 'maximum',
  task: initialTask({ goal: 'Find the maximum of three numbers', numbers: [1, 6, 2] }),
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
        const turn = await t.send(message(job))
        t.succeeded()
        t.usedNoTools()
        t.eventOrder([{ type: 'turn.started' }, { type: 'turn.completed' }])
        t.check(reply('grader', turn.message).decision, equals('ready'))
      }
    },
    {
      id: 'missing',
      async test(t) {
        const turn = await t.send(message({ ...job, missing: ['numbers.json'] }))
        t.succeeded()
        t.usedNoTools()
        t.check(reply('grader', turn.message).decision, equals('blocked'))
      }
    },
    {
      id: 'incompatible',
      async test(t) {
        const turn = await t.send(
          message({
            ...job,
            role: 'reviewer',
            title: 'units',
            children: dashboardPlan(true),
            task: initialTask({
              example: 'mission',
              goal: 'Flight dashboard with altitude, peak and first temperature above 80 °C'
            })
          })
        )
        t.succeeded()
        t.usedNoTools()
        t.check(reply('reviewer', turn.message).approved, equals(false))
      }
    },
    {
      id: 'worker',
      async test(t) {
        const turn = await t.send(message({ ...job, role: 'worker' }), {
          workspaceFiles: { 'numbers.json': '[1,6,2]' }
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
