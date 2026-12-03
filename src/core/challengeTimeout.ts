import {
  READ_DIGITS_CHALLENGE_TIMEOUT_MS,
  SESSION_CHALLENGE_TIMEOUT_MS,
} from './config.ts'
import type { SessionChallenge } from './challengeEngine.ts'

export function getChallengeTimeoutMs(challenge: SessionChallenge): number {
  return challenge.type === 'READ_DIGITS'
    ? READ_DIGITS_CHALLENGE_TIMEOUT_MS
    : SESSION_CHALLENGE_TIMEOUT_MS
}
