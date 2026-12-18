import { defineEvalConfig } from '@grok/agent-sdk/evals'

export default defineEvalConfig({ maxConcurrency: 2, timeoutMs: 90000 })
