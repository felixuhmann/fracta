import { Component, Suspense, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

export class AsyncView extends Component<{ name: string; children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    const { name, children } = this.props
    if (this.state.failed)
      return (
        <div>
          <p role="alert">Could not open {name}. Reload to get the latest version.</p>
          <Button variant="outline" onClick={() => location.reload()}>
            Reload page
          </Button>
        </div>
      )
    return <Suspense fallback={<output>Opening {name}…</output>}>{children}</Suspense>
  }
}
