import { UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { Public, TelegramAuthGuard } from './telegram-auth.guard';

class Controller {
  @Public() public() {}
  protected() {}
}

describe('TelegramAuthGuard', () => {
  it('allows public tournament data while still protecting private endpoints', () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const guard = new TelegramAuthGuard(new Reflector());
      const request = { headers: {} };
      expect(guard.canActivate(new ExecutionContextHost([request], Controller, Controller.prototype.public))).toBe(true);
      expect(() => guard.canActivate(new ExecutionContextHost([request], Controller, Controller.prototype.protected))).toThrow(UnauthorizedException);
    } finally {
      if (original === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original;
    }
  });
});
