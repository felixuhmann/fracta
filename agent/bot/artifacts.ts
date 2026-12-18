import { defineArtifacts } from '@grok/agent-sdk'
import { z } from 'zod'

export default defineArtifacts({
  agentTool: false,
  kinds: {
    output: {
      description: 'Verified Fracta output',
      schema: z.strictObject({
        runId: z.uuid(),
        nodeId: z.string(),
        revision: z.int().positive(),
        name: z.string(),
        digest: z.string().regex(/^[0-9a-f]{64}$/)
      })
    }
  }
})
