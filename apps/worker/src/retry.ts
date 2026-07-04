export type RetryStrategy = 'FIXED' | 'LINEAR' | 'EXPONENTIAL';

export interface RetryPolicy {
  strategy: RetryStrategy;
  initialDelaySeconds: number;
  maxDelaySeconds: number;
  backoffMultiplier: number;
  jitter: boolean;
}

export function calculateRetryDelayMs(
  attempt: number,
  policy: RetryPolicy,
  random: () => number = Math.random
): number {
  const baseMs = policy.initialDelaySeconds * 1000;
  let delay: number;
  if (policy.strategy === 'FIXED') delay = baseMs;
  else if (policy.strategy === 'LINEAR') delay = baseMs * attempt;
  else delay = baseMs * Math.pow(policy.backoffMultiplier, Math.max(0, attempt - 1));

  delay = Math.min(delay, policy.maxDelaySeconds * 1000);
  if (policy.jitter) {
    // Full jitter prevents a thundering herd when a downstream service recovers.
    delay = Math.floor(random() * delay);
  }
  return Math.max(0, Math.floor(delay));
}
