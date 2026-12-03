import { withBasePath } from '../core/routes'

export function NotFoundPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-5xl flex-col items-center justify-center px-4 py-16 text-center text-[#102a3a]">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-teal-700">
        404 · Page not found
      </p>
      <h1 className="mt-3 text-3xl font-bold">This page doesn’t exist.</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-slate-600">
        The address may be incorrect, or the page may have moved.
      </p>
      <a
        href={withBasePath('/')}
        className="mt-6 rounded-xl bg-[#0b3545] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#125064] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
      >
        Return to verification
      </a>
    </main>
  )
}
