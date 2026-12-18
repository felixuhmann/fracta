import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  useExternalStoreRuntime,
  type ThreadMessage
} from '@assistant-ui/react'
import { ArrowUp } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

const empty: ThreadMessage[] = []
export function Composer({
  resume = false,
  allowEmpty = false,
  busy,
  disabled,
  send,
  children
}: {
  resume?: boolean
  allowEmpty?: boolean
  busy: boolean
  disabled: boolean
  send: (value: string) => Promise<boolean>
  children: ReactNode
}) {
  const [hasText, setHasText] = useState(false)
  const runtime = useExternalStoreRuntime({
    messages: empty,
    isSendDisabled: disabled || busy,
    onNew: async (message) => {
      const text = message.content.find((p) => p.type === 'text')?.text ?? ''
      if (disabled || busy || !text.trim() || !(await send(text))) runtime.thread.composer.setText(text)
      else setHasText(false)
    }
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ComposerPrimitive.Root
        id={resume ? 'resume' : 'draft'}
        className="composer"
        onSubmit={(event) => {
          if (!hasText || disabled || busy) {
            event.preventDefault()
            if (allowEmpty && !busy && !disabled) void send('')
          }
        }}
      >
        <ComposerPrimitive.Input
          id={resume ? 'answer' : 'goal'}
          aria-label={resume ? 'Resolution' : 'Prompt'}
          placeholder={
            resume ? 'Add a clarification or change the guardrails…' : 'Describe the result you want…'
          }
          submitMode="ctrlEnter"
          minRows={resume ? 2 : 4}
          maxRows={10}
          addAttachmentOnPaste={false}
          disabled={busy}
          maxLength={16000}
          required={!allowEmpty}
          onChange={(e) => setHasText(!!e.currentTarget.value.trim())}
        />
        <div className="composer-actions">
          {children}
          <Button
            id={resume ? 'submit-answer' : 'start'}
            type="submit"
            title="⌘ / Ctrl + Enter"
            disabled={busy || disabled || (!hasText && !allowEmpty)}
          >
            {resume ? 'Resume run' : 'Start run'}
            <ArrowUp />
          </Button>
        </div>
      </ComposerPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}
