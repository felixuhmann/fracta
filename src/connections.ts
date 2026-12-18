import { complete, listModels, type Recorder } from './xai.ts'
import { TurnQueue } from './queue.ts'
import { RequestError } from './coordinator.ts'
import type { Admission, Job } from './contracts.ts'

export class Connections {
  private accounts = new Map<string, { key: string; models: string[]; cancel: AbortController }>()
  private queue = new TurnQueue()
  constructor(
    readonly live: boolean,
    private record?: Recorder
  ) {}
  mode(owner: string) {
    const account = this.accounts.get(owner)
    const models = account?.models ?? []
    return {
      live: this.live,
      connected: !!account,
      models,
      model: models.includes('grok-4.7') ? 'grok-4.7' : models[0]
    }
  }
  async connect(owner: string, key: string) {
    const models = await listModels(key).catch(() => {
      throw new RequestError(
        'Could not verify the key with xAI. Check your API key and network connection.',
        422
      )
    })
    if (!models.length) throw new RequestError('This key has no text models available.', 422)
    this.disconnect(owner)
    this.accounts.set(owner, { key, models, cancel: new AbortController() })
    return this.mode(owner)
  }
  disconnect(owner: string) {
    this.accounts.get(owner)?.cancel.abort()
    this.accounts.delete(owner)
    return this.mode(owner)
  }
  select(owner: string, model?: string) {
    const mode = this.mode(owner)
    if (!model && this.live && !mode.connected) return
    if (!mode.connected) throw new RequestError('Connect a Grok API key to run your own prompt.', 409)
    if (model && !mode.models.includes(model)) throw new RequestError('Select an available Grok model.', 422)
    return model ?? mode.model
  }
  async open(job: Job, admission: Admission) {
    const { owner, model, running } = admission
    const account = this.accounts.get(owner)
    return this.queue.submit(running, async (signal, progress) => {
      if (!account || account.cancel.signal.aborted || !model || !account.models.includes(model))
        return { status: 'cancelled', text: '', files: {} }
      return complete(
        account.key,
        model,
        job,
        AbortSignal.any([signal, account.cancel.signal]),
        this.record,
        progress
      )
    })
  }
}
