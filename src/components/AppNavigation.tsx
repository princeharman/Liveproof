import { getAppRoute } from '../core/routes'

interface AppNavigationProps {
  pathname: string
}

const LINKS = [
  { href: '/', label: 'Verify', path: '/' },
  { href: '/log', label: 'Log', path: '/log' },
  { href: '/dashboard', label: 'Dashboard', path: '/dashboard' },
]

export function AppNavigation({ pathname }: AppNavigationProps) {
  const route = getAppRoute(pathname, import.meta.env.DEV)
  const activePath =
    route === 'log' ? '/log' : route === 'dashboard' ? '/dashboard' : '/'

  return (
    <nav
      aria-label="Main navigation"
      className="border-b border-white/10 bg-[#071b2c] px-4 py-3 text-white shadow-lg shadow-slate-950/5"
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
        <a href="/" className="flex items-center gap-2.5 font-bold tracking-tight">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-400 text-[#071b2c]">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              className="h-5 w-5"
            >
              <path
                d="M12 3 19 6v5c0 4.5-2.9 8-7 10-4.1-2-7-5.5-7-10V6l7-3Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path
                d="m9 12 2 2 4-4"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>LiveProof</span>
        </a>
        <ul className="flex flex-wrap gap-2 text-sm">
          {LINKS.map(({ href, label, path }) => {
            const isActive = activePath === path
            return (
              <li key={path}>
                <a
                  href={href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`rounded-lg px-3 py-2 font-medium transition-colors ${
                    isActive
                      ? 'bg-white/10 text-teal-200'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {label}
                </a>
              </li>
            )
          })}
        </ul>
      </div>
    </nav>
  )
}
