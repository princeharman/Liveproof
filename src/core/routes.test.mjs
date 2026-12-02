import assert from 'node:assert/strict'
import test from 'node:test'
import { getAppRoute, normalizePathname } from './routes.ts'

test('normalizes root and trailing slashes', () => {
  assert.equal(normalizePathname('/'), '/')
  assert.equal(normalizePathname('/dashboard///'), '/dashboard')
})

test('recognizes known routes and the development-only detector page', () => {
  assert.equal(getAppRoute('/', false), 'verify')
  assert.equal(getAppRoute('/log/', false), 'log')
  assert.equal(getAppRoute('/dashboard', false), 'dashboard')
  assert.equal(getAppRoute('/test-detectors', true), 'detectors')
  assert.equal(getAppRoute('/test-detectors', false), 'notFound')
})

test('returns not found for unknown paths', () => {
  assert.equal(getAppRoute('/unknown', false), 'notFound')
  assert.equal(getAppRoute('/dashboard/settings', true), 'notFound')
})
