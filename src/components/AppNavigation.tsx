import './ui/shiny-button.css'
import { getAppRoute, withBasePath } from '../core/routes'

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
      className="app-navigation border-b border-white/10 bg-[#071b2c]/80 px-4 py-3 text-white shadow-lg shadow-slate-950/5 backdrop-blur-md"
    >
      <div className="app-navigation__inner mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
        <a
          href={withBasePath('/')}
          className="app-navigation__brand flex shrink-0 items-center rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-200"
        >
          <img
            src={withBasePath('/liveproof-logo-full-dark.svg')}
            alt="LiveProof — Verify real humans"
            className="h-9 w-auto max-w-[42vw] rounded-lg sm:h-10 sm:max-w-none"
          />
        </a>
        <ul className="flex flex-wrap gap-2 text-sm">
          {LINKS.map(({ href, label, path }) => {
            const isActive = activePath === path
            return (
              <li key={path}>
                <a
                  href={withBasePath(href)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`shiny-cta shiny-cta--primary shiny-cta--sm shiny-nav-link app-navigation__link${isActive ? ' is-active' : ''}`}
                >
                  <span>{label}</span>
                </a>
              </li>
            )
          })}
        </ul>
      </div>
    </nav>
  )
}
