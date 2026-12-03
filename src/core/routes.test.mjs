import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getAppRoute,
  normalizePathname,
  withBasePath,
} from './routes.ts'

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

test('normalizes app routes under a repository base path', () => {
  assert.equal(normalizePathname('/Liveproof/', '/Liveproof/'), '/')
  assert.equal(normalizePathname('/Liveproof/log', '/Liveproof/'), '/log')
  assert.equal(
    normalizePathname('/elsewhere/log', '/Liveproof/'),
    '/elsewhere/log',
  )
})

test('prefixes app links and assets with the repository base path', () => {
  assert.equal(withBasePath('/', '/Liveproof/'), '/Liveproof/')
  assert.equal(
    withBasePath('/models/face_landmarker.task', '/Liveproof/'),
    '/Liveproof/models/face_landmarker.task',
  )
})
