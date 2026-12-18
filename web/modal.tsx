import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function Modal({
  title,
  children,
  onClose,
  wide = false,
  inspector = false
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
  inspector?: boolean
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className={'dialog' + (wide ? ' wide' : '') + (inspector ? ' inspector' : '')}
      >
        <DialogHeader className="mb-5 pr-8 text-left">
          <DialogTitle className="text-xl font-medium tracking-tight">{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}
