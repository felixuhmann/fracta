import { useState, type ReactNode } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function Modal({
  title,
  badge,
  children,
  onClose,
  wide = false,
  inspector = false
}: {
  title: string
  badge?: ReactNode
  children: ReactNode
  onClose: () => void
  wide?: boolean
  inspector?: boolean
}) {
  const [opener] = useState(() => document.activeElement)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (document.activeElement === document.body && opener instanceof HTMLElement)
            opener.focus({ preventScroll: true })
        }}
        aria-describedby={undefined}
        className={'dialog' + (wide ? ' wide' : '') + (inspector ? ' inspector' : '')}
      >
        <DialogHeader className="flex-row items-center justify-between pr-10 text-left">
          <DialogTitle className="text-xl font-medium tracking-tight">{title}</DialogTitle>
          {badge}
        </DialogHeader>
        <div className="dialog-body">{children}</div>
      </DialogContent>
    </Dialog>
  )
}
