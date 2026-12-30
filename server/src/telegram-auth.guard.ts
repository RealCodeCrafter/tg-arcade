import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHmac } from 'node:crypto';

export const Public = () => SetMetadata('arcadePublic', true);

@Injectable()
export class TelegramAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>('arcadePublic', [context.getHandler(), context.getClass()])) return true;
    const request = context.switchToHttp().getRequest();
    const initData = request.headers['x-telegram-init-data'] as string | undefined;

    if (process.env.NODE_ENV !== 'production' && !initData) {
      request.telegramUser = {
        id: 999999999,
        first_name: 'Demo',
        username: 'demo_user',
      };
      return true;
    }
    if (!initData) throw new UnauthorizedException('Telegram initData is required');

    const botToken = process.env.BOT_TOKEN;
    if (!botToken) throw new UnauthorizedException('Telegram bot is not configured');

    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    params.delete('hash');
    params.sort();
    const dataCheckString = Array.from(params.entries())
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

    const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
    const calculatedHash = createHmac('sha256', secret).update(dataCheckString).digest('hex');
    if (!hash || calculatedHash !== hash) throw new UnauthorizedException('Invalid Telegram signature');

    const authDate = Number(params.get('auth_date') ?? 0);
    if (Date.now() / 1000 - authDate > 86400) throw new UnauthorizedException('Telegram session expired');

    request.telegramUser = JSON.parse(params.get('user') ?? '{}');
    return true;
  }
}
