import { lazy, Suspense } from 'react'
import { ChallengePanel } from './components/ChallengePanel'
import { NotFoundPage } from './components/NotFoundPage'
import { AppNavigation } from './components/AppNavigation'
import { getAppRoute, normalizePathname } from './core/routes'

const DetectorTestPage = import.meta.env.DEV
  ? lazy(() =>
      import('./components/DetectorTestPage').then(
        ({ DetectorTestPage: Page }) => ({ default: Page }),
      ),
    )
  : null

const AttemptLog = lazy(() =>
  import('./components/AttemptLog').then(({ AttemptLog: Page }) => ({
    default: Page,
  })),
)
const DashboardPage = lazy(() =>
  import('./components/DashboardPage').then(({ DashboardPage: Page }) => ({
    default: Page,
  })),
)

function App() {
  const pathname = normalizePathname(window.location.pathname)
  const route = getAppRoute(pathname, import.meta.env.DEV)

  return (
    <>
      <AppNavigation pathname={pathname} />
      <Suspense
        fallback={
          <main className="mx-auto w-full max-w-5xl px-4 py-8 text-sm text-slate-600">
            Loading page...
          </main>
        }
      >
        {route === 'detectors' && DetectorTestPage ? (
          <DetectorTestPage />
        ) : route === 'log' ? (
          <AttemptLog />
        ) : route === 'dashboard' ? (
          <DashboardPage />
        ) : route === 'verify' ? (
          <ChallengePanel />
        ) : (
          <NotFoundPage />
        )}
      </Suspense>
    </>
  )
}

export default App
