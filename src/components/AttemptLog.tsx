import { useEffect, useMemo, useState } from 'react'
import { getChallengeInstruction } from '../core/challengeEngine'
import { db, type Attempt } from '../store/db'
import { ShinyButton } from './ui/shiny-button'

type AttemptFilter = 'ALL' | 'PASS' | 'FAIL'

function csvCell(value: unknown): string {
  const text =
    typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)
  return `"${text.replace(/"/g, '""')}"`
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

export function AttemptLog() {
  const [attempts, setAttempts] = useState<Attempt[]>([])
  const [filter, setFilter] = useState<AttemptFilter>('ALL')
  const [isLoading, setIsLoading] = useState(true)
  const [isClearing, setIsClearing] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    let isCurrent = true
    void db.attempts
      .orderBy('startedAt')
      .reverse()
      .toArray()
      .then((storedAttempts) => {
        if (isCurrent) {
          setAttempts(storedAttempts)
          setErrorMessage(null)
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setErrorMessage(
            `Local attempt history could not be loaded: ${
              error instanceof Error ? error.message : String(error)
            }`,
          )
        }
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoading(false)
        }
      })

    return () => {
      isCurrent = false
    }
  }, [reloadToken])

  const visibleAttempts = useMemo(
    () =>
      filter === 'ALL'
        ? attempts
        : attempts.filter((attempt) => attempt.verdict === filter),
    [attempts, filter],
  )

  async function clearAllAttempts() {
    if (!window.confirm('Clear all locally stored verification attempts?')) {
      return
    }

    setIsClearing(true)
    setErrorMessage(null)
    try {
      await db.attempts.clear()
      setAttempts([])
    } catch (error) {
      setErrorMessage(
        `Local attempt history could not be cleared: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    } finally {
      setIsClearing(false)
    }
  }

  function exportCsv() {
    try {
      const headers = [
        'id',
        'startedAt',
        'durationMs',
        'challenges',
        'flags',
        'confidence',
        'breakdown',
        'verdict',
        'failReason',
      ]
      const rows = visibleAttempts.map((attempt) => [
        attempt.id,
        new Date(attempt.startedAt).toISOString(),
        attempt.durationMs,
        attempt.challenges.map((entry) => ({
          instruction: getChallengeInstruction(entry.challenge),
          outcome: entry.outcome,
          latencyMs: entry.latencyMs,
        })),
        attempt.flags,
        attempt.confidence,
        attempt.breakdown,
        attempt.verdict,
        attempt.failReason ?? '',
      ])
      const csv = [
        headers.map(csvCell).join(','),
        ...rows.map((row) => row.map(csvCell).join(',')),
      ].join('\r\n')
      const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      )
      const link = document.createElement('a')
      link.href = url
      link.download = 'liveproof-attempts.csv'
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (error) {
      setErrorMessage(
        `The CSV export could not be created: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }

  function retryLoading() {
    setIsLoading(true)
    setReloadToken((token) => token + 1)
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-6 px-4 py-8 text-slate-900">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Attempt log</h1>
        <p className="mt-2 text-sm text-slate-600">
          Verification results are stored only in this browser.
        </p>
      </header>

      <section
        aria-label="Attempt log controls"
        className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4"
      >
        <label className="flex flex-col gap-1 text-sm font-medium">
          Filter results
          <select
            value={filter}
            onChange={(event) => {
              const nextFilter = event.currentTarget.value
              if (
                nextFilter === 'ALL' ||
                nextFilter === 'PASS' ||
                nextFilter === 'FAIL'
              ) {
                setFilter(nextFilter)
              }
            }}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-3"
          >
            <option value="ALL">All attempts</option>
            <option value="PASS">PASS</option>
            <option value="FAIL">FAIL</option>
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <ShinyButton
            size="sm"
            onClick={exportCsv}
            disabled={visibleAttempts.length === 0}
          >
            Export CSV
          </ShinyButton>
          <ShinyButton
            size="sm"
            variant="danger"
            onClick={() => void clearAllAttempts()}
            disabled={attempts.length === 0 || isClearing}
          >
            {isClearing ? 'Clearing...' : 'Clear all'}
          </ShinyButton>
        </div>
      </section>

      {errorMessage && (
        <div className="flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-sm text-red-700">{errorMessage}</p>
          <ShinyButton
            size="sm"
            onClick={retryLoading}
          >
            Retry
          </ShinyButton>
        </div>
      )}

      {isLoading ? (
        <p role="status" className="text-sm text-slate-600">
          Loading local attempts...
        </p>
      ) : visibleAttempts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
          {attempts.length === 0
            ? 'No attempts have been recorded yet.'
            : `No ${filter} attempts found.`}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Started
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Verdict
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Confidence
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Duration
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Details
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleAttempts.map((attempt) => (
                <tr key={attempt.id} className="border-t border-slate-200">
                  <td className="whitespace-nowrap px-4 py-3">
                    {formatDate(attempt.startedAt)}
                  </td>
                  <td
                    className={`px-4 py-3 font-semibold ${
                      attempt.verdict === 'PASS'
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {attempt.verdict}
                  </td>
                  <td className="px-4 py-3">
                    {attempt.confidence.toFixed(1)}%
                  </td>
                  <td className="px-4 py-3">
                    {(attempt.durationMs / 1000).toFixed(1)}s
                  </td>
                  <td className="px-4 py-3">
                    <details>
                      <summary className="cursor-pointer font-medium text-blue-700">
                        Expand
                      </summary>
                      <div className="mt-3 min-w-80 space-y-3">
                        <section>
                          <h3 className="font-semibold">Challenges</h3>
                          <ul className="mt-1 space-y-1">
                            {attempt.challenges.map((entry, index) => (
                              <li key={`${entry.challenge.type}-${index}`}>
                                <span
                                  className={
                                    entry.outcome === 'passed'
                                      ? 'text-emerald-700'
                                      : 'text-red-700'
                                  }
                                >
                                  {entry.outcome === 'passed' ? '✓' : '✗'}{' '}
                                  {entry.outcome}
                                </span>
                                {' — '}
                                {getChallengeInstruction(entry.challenge)}
                                {entry.latencyMs !== null &&
                                  ` (${(entry.latencyMs / 1000).toFixed(1)}s)`}
                              </li>
                            ))}
                          </ul>
                        </section>
                        <section>
                          <h3 className="font-semibold">Flags</h3>
                          {attempt.flags.length === 0 ? (
                            <p>None</p>
                          ) : (
                            <ul className="mt-1 space-y-1">
                              {attempt.flags.map((flag) => (
                                <li key={flag.code}>
                                  {flag.severity}: {flag.message}
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>
                        {attempt.failReason && (
                          <p className="text-red-700">
                            {attempt.failReason}
                          </p>
                        )}
                      </div>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
