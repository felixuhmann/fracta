import { complete, listModels, type Recorder } from './xai.ts'
import { TurnQueue } from './queue.ts'
import { RequestError } from './coordinator.ts'
import type { Admission, Job } from './contracts.ts'

type Account = { key: string; models: string[]; cancel: AbortController }

async function account(key: string): Promise<Account> {
  const models = await listModels(key).catch(() => {
    throw new RequestError(
      'Could not verify the key with xAI. Check your API key and network connection.',
      422
    )
  })
  if (!models.length) throw new RequestError('This key has no text models available.', 422)
  return { key, models, cancel: new AbortController() }
}

export class Connections {
  private accounts = new Map<string, Account>()
  private queue = new TurnQueue()
  constructor(
    readonly live: boolean,
    private record?: Recorder,
    // Used by every owner who has not connected a key of their own.
    private shared?: Account
  ) {}
  static async create(live: boolean, record?: Recorder, key = process.env.XAI_API_KEY?.trim()) {
    const shared = key
      ? await account(key).catch((error) => {
          console.error('XAI_API_KEY ignored: ' + error.message)
          return undefined
        })
      : undefined
    return new Connections(live, record, shared)
  }
  private account(owner: string) {
    return this.accounts.get(owner) ?? this.shared
  }
  mode(owner: string) {
    const account = this.account(owner)
    const models = account?.models ?? []
    return {
      live: this.live,
      connected: !!account,
      shared: !!account && account === this.shared,
      models,
      model: models.includes('grok-4.7') ? 'grok-4.7' : models[0]
    }
  }
  async connect(owner: string, key: string) {
    const connected = await account(key)
    this.disconnect(owner)
    this.accounts.set(owner, connected)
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
    const account = this.account(owner)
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
