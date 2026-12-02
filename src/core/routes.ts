export type AppRoute = 'verify' | 'log' | 'dashboard' | 'detectors' | 'notFound'

export function normalizePathname(pathname: string): string {
  return pathname.replace(/\/+$/, '') || '/'
}

export function getAppRoute(pathname: string, isDev: boolean): AppRoute {
  const normalizedPathname = normalizePathname(pathname)

  if (normalizedPathname === '/') return 'verify'
  if (normalizedPathname === '/log') return 'log'
  if (normalizedPathname === '/dashboard') return 'dashboard'
  if (normalizedPathname === '/test-detectors' && isDev) return 'detectors'
  return 'notFound'
}
