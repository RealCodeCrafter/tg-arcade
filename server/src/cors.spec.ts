import { isAllowedOrigin } from './cors';

describe('frontend CORS', () => {
  it('allows the deployed fruit game and project preview domains', () => {
    expect(isAllowedOrigin('https://tg-arcade-tapc.vercel.app')).toBe(true);
    expect(isAllowedOrigin('https://tg-arcade-tapc-git-main.vercel.app')).toBe(true);
    expect(isAllowedOrigin('https://other-project.vercel.app')).toBe(false);
    expect(isAllowedOrigin('https://tg-arcade-tapc.vercel.app.evil.test')).toBe(false);
  });
});
