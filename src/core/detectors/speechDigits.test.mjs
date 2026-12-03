import assert from 'node:assert/strict'
import test from 'node:test'
import {
  matchSpokenDigits,
  mergeSpokenDigitSegments,
  normalizeSpokenDigits,
} from './speechDigits.ts'

test('matches exact digits', () => {
  assert.equal(matchSpokenDigits('3798', '3798'), true)
})

test('matches digits with arbitrary spacing and punctuation', () => {
  assert.equal(matchSpokenDigits('3 7, 98', '3798'), true)
  assert.equal(matchSpokenDigits('37 98', '3 7 9 8'), true)
})

test('converts spoken number words to digits', () => {
  assert.equal(matchSpokenDigits('three seven nine eight', '3798'), true)
})

test('normalizes common digit homophones', () => {
  assert.equal(normalizeSpokenDigits('to for ate O'), '2480')
})

test('merges partial digit transcripts across pauses without accepting wrong order', () => {
  assert.equal(mergeSpokenDigitSegments('', '12', '1234'), '12')
  assert.equal(mergeSpokenDigitSegments('12', '234', '1234'), '1234')
  assert.equal(mergeSpokenDigitSegments('12', '34', '1234'), '1234')
  assert.equal(mergeSpokenDigitSegments('12', '43', '1234'), '')
})

test('rejects unrelated speech around the displayed digits', () => {
  const transcript = 'Please, um, say three seven nine eight now.'
  assert.equal(normalizeSpokenDigits(transcript), '')
  assert.equal(matchSpokenDigits(transcript, '3798'), false)
})

test('does not match a wrong digit sequence', () => {
  assert.equal(matchSpokenDigits('three seven nine six', '3798'), false)
  assert.equal(matchSpokenDigits('3796', '3798'), false)
})
