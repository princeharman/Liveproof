import assert from 'node:assert/strict'
import test from 'node:test'
import { scoreSession } from './scoring.ts'

const challenge = { type: 'READ_DIGITS', targetDigits: '1234' }
const report = {
  flags: [],
  sessionDurationMs: 1000,
  faceLostDurationMs: 0,
  multiFaceDurationMs: 0,
  lowLightDurationMs: 0,
  glareDurationMs: 0,
  motionDurationMs: 1000,
}

function scoreWithEvidence(evidence, sessionError) {
  return scoreSession(
    [challenge],
    [
      {
        index: 0,
        challenge,
        latencyMs: 5000,
        result: { passed: true, recognizedDigits: '1234', evidence },
      },
    ],
    report,
    sessionError,
  )
}

test('session scoring rejects a read-digits pass without speech evidence', () => {
  const score = scoreWithEvidence({
    speechMatchPercent: 0,
    audioEvidence: 0,
    mouthActivity: 1,
    audioVisualSync: 0,
  })

  assert.equal(score.verdict, 'FAIL')
  assert.match(score.failReason, /0 of 1 challenges passed/i)
})

test('session scoring rejects wrong speech even when other evidence is present', () => {
  const score = scoreSession(
    [challenge],
    [
      {
        index: 0,
        challenge,
        latencyMs: 5000,
        result: {
          passed: true,
          recognizedDigits: '1235',
          evidence: {
            speechMatchPercent: 75,
            audioEvidence: 1,
            mouthActivity: 1,
            audioVisualSync: 1,
          },
        },
      },
    ],
    report,
  )

  assert.equal(score.verdict, 'FAIL')
})

test('session scoring passes only when every read-digits proof is present', () => {
  const score = scoreWithEvidence({
    speechMatchPercent: 100,
    audioEvidence: 1,
    mouthActivity: 1,
    audioVisualSync: 1,
  })

  assert.equal(score.verdict, 'PASS')
})

test('session errors cannot produce a pass even with complete challenge evidence', () => {
  const score = scoreWithEvidence(
    {
      speechMatchPercent: 100,
      audioEvidence: 1,
      mouthActivity: 1,
      audioVisualSync: 1,
    },
    'A session error occurred.',
  )

  assert.equal(score.verdict, 'FAIL')
})
