const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0',
  o: '0',
  oh: '0',
  one: '1',
  won: '1',
  two: '2',
  too: '2',
  to: '2',
  three: '3',
  four: '4',
  for: '4',
  fore: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  ate: '8',
  nine: '9',
}

export function normalizeSpokenDigits(transcript: string): string {
  const tokens = transcript.toLowerCase().match(/[a-z]+|\d+/g) ?? []
  if (
    tokens.length === 0 ||
    tokens.some(
      (token) => SPOKEN_DIGITS[token] === undefined && !/^\d+$/.test(token),
    )
  ) {
    return ''
  }

  return tokens
    .map((token) => SPOKEN_DIGITS[token] ?? (/^\d+$/.test(token) ? token : ''))
    .join('')
}

export function mergeSpokenDigitSegments(
  previous: string,
  next: string,
  expected: string,
): string {
  if (!/^\d+$/.test(next) || !/^\d+$/.test(expected)) {
    return ''
  }

  const maximumOverlap = Math.min(previous.length, next.length)
  for (let overlap = maximumOverlap; overlap >= 0; overlap -= 1) {
    if (overlap > 0 && !previous.endsWith(next.slice(0, overlap))) {
      continue
    }

    const merged = previous + next.slice(overlap)
    if (expected.startsWith(merged)) {
      return merged
    }
  }

  return ''
}

export function matchSpokenDigits(
  transcript: string,
  expected: string,
): boolean {
  const normalizedExpected = normalizeSpokenDigits(expected)
  return (
    normalizedExpected.length > 0 &&
    /^\d+$/.test(normalizedExpected) &&
    normalizeSpokenDigits(transcript) === normalizedExpected
  )
}
