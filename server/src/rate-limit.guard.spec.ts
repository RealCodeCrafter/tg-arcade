import { ExecutionContext } from '@nestjs/common';
import { ApiRateLimitGuard } from './rate-limit.guard';

describe('ApiRateLimitGuard', () => {
  const context = (id?: string, ip = '127.0.0.1') => {
    const setHeader = jest.fn();
    return { setHeader, context: { switchToHttp: () => ({ getRequest: () => ({ telegramUser: id ? { id } : undefined, ip, path: '/api/hub/state' }), getResponse: () => ({ setHeader }) }) } as unknown as ExecutionContext };
  };

  it('limits separate users independently and returns retry-after', () => {
    const guard = new ApiRateLimitGuard();
    for (let index = 0; index < 5; index += 1) expect(guard.canActivate(context('1').context)).toBe(true);
    expect(() => guard.canActivate(context('1').context)).toThrow('Juda ko‘p');
    expect(guard.canActivate(context('2').context)).toBe(true);
  });

  it('resets a window and gives public traffic a separate IP limit', () => {
    const guard = new ApiRateLimitGuard();
    jest.useFakeTimers();
    try {
      for (let index = 0; index < 30; index += 1) expect(guard.canActivate(context().context)).toBe(true);
      const next = context();
      expect(() => guard.canActivate(next.context)).toThrow();
      expect(next.setHeader).toHaveBeenCalledWith('Retry-After', 1);
      expect(guard.canActivate(context(undefined, '127.0.0.2').context)).toBe(true);
      jest.advanceTimersByTime(1000);
      expect(guard.canActivate(context().context)).toBe(true);
    } finally { jest.useRealTimers(); }
  });
});
