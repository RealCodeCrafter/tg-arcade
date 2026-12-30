import { adOutcome } from '../../games/ad-outcome';

describe('AdsGram completion outcomes', () => {
  it('recognizes actual completion and explicit skip', () => {
    expect(adOutcome({ done: true, error: false, state: 'destroy' })).toBe('reward');
    expect(adOutcome({ done: false, error: false, state: 'playing' })).toBe('skip');
    expect(adOutcome({ done: false, error: false, state: 'load' })).toBe('error');
  });

  it('does not treat AdsGram anti-fraud as a reward even though done is true', () => {
    expect(adOutcome({ done: true, error: false, description: 'Anti-fraud: suspicious activity, the reward is not counted.' })).toBe('not-suitable');
    expect(adOutcome({ done: true, description: 'Антифрод: подозрительная активность' })).toBe('not-suitable');
  });

  it('does not treat an empty SDK response as a skip', () => {
    expect(adOutcome(undefined)).toBe('unknown');
    expect(adOutcome({})).toBe('unknown');
  });
});
