import { defineAgent } from '@grok/agent-sdk'
import { homedir } from 'node:os'
import { join } from 'node:path'

export default defineAgent({
  name: 'Fracta',
  model: 'composer-2.5',
  tools: ['read','edit','ls'],
  local: {sandbox:true, cwd:join(homedir(),'.fracta','workspaces')},
  concurrency: {maxRunningTurns:2}
})
