import { describe, expect, it } from 'vitest';
import { calculateRetryDelayMs } from '../retry.js';

describe('retry delay strategies', () => {
  const base = {
    initialDelaySeconds: 5,
    maxDelaySeconds: 100,
    backoffMultiplier: 2,
    jitter: false
  };

  it('calculates fixed delay', () => {
    expect(calculateRetryDelayMs(4, { ...base, strategy: 'FIXED' })).toBe(5_000);
  });

  it('calculates linear delay', () => {
    expect(calculateRetryDelayMs(4, { ...base, strategy: 'LINEAR' })).toBe(20_000);
  });

  it('calculates exponential delay and caps it', () => {
    expect(calculateRetryDelayMs(4, { ...base, strategy: 'EXPONENTIAL' })).toBe(40_000);
    expect(calculateRetryDelayMs(9, { ...base, strategy: 'EXPONENTIAL' })).toBe(100_000);
  });

  it('applies deterministic full jitter', () => {
    expect(calculateRetryDelayMs(2, { ...base, strategy: 'EXPONENTIAL', jitter: true }, () => 0.5))
      .toBe(5_000);
  });
});
