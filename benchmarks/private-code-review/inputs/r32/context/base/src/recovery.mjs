const retryable = new Set(['BUSY', 'TIMEOUT', 'INCOMPLETE']);

export function shouldRetry(error, attemptsRemaining) {
  return attemptsRemaining > 0 && retryable.has(error.code);
}
