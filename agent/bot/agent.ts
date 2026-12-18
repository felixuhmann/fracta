import { defineAgent } from '@grok/agent-sdk'
import { homedir } from 'node:os'
import { join } from 'node:path'

export default defineAgent({
  name: 'Fracta',
  model: 'grok-4.7',
  // Built-in web tools bill to Grok Build credits. Every role may use them.
  tools: ['read', 'edit', 'ls', 'webSearch', 'webFetch'],
  local: { sandbox: true, cwd: join(homedir(), '.fracta', 'workspaces') },
  concurrency: { maxRunningTurns: 2 }
})
