import { Component, type ErrorInfo, type ReactNode } from 'react'
import { ShinyButton } from './ui/shiny-button'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('LiveProof encountered a rendering error.', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return (
        <main
          role="alert"
          className="mx-auto flex min-h-screen w-full max-w-xl flex-col items-center justify-center gap-4 px-4 text-center text-slate-900"
        >
          <h1 className="text-2xl font-bold">LiveProof needs to restart</h1>
          <p className="text-sm text-slate-600">
            Something unexpected interrupted the app. Your camera frames stay
            on this device. Reload the page to try again.
          </p>
          <ShinyButton
            onClick={() => window.location.reload()}
          >
            Reload LiveProof
          </ShinyButton>
        </main>
      )
    }

    return this.props.children
  }
}
