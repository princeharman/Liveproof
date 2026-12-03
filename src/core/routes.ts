export type AppRoute = 'verify' | 'log' | 'dashboard' | 'detectors' | 'notFound'

const DEFAULT_BASE_URL = import.meta.env?.BASE_URL ?? '/'

export function withBasePath(
  path: string,
  baseUrl = DEFAULT_BASE_URL,
): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${base}${path.replace(/^\/+/, '')}`
}

export function normalizePathname(
  pathname: string,
  baseUrl = DEFAULT_BASE_URL,
): string {
  const normalizedPathname = pathname.replace(/\/+$/, '') || '/'
  const basePath = baseUrl.replace(/\/+$/, '')

  if (!basePath) return normalizedPathname
  if (normalizedPathname === basePath) return '/'
  if (normalizedPathname.startsWith(`${basePath}/`)) {
    return normalizedPathname.slice(basePath.length) || '/'
  }

  return normalizedPathname
}

export function getAppRoute(pathname: string, isDev: boolean): AppRoute {
  const normalizedPathname = normalizePathname(pathname)

  if (normalizedPathname === '/') return 'verify'
  if (normalizedPathname === '/log') return 'log'
  if (normalizedPathname === '/dashboard') return 'dashboard'
  if (normalizedPathname === '/test-detectors' && isDev) return 'detectors'
  return 'notFound'
}
