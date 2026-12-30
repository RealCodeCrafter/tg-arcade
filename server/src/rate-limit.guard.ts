import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';

@Injectable()
export class ApiRateLimitGuard implements CanActivate {
  private readonly entries = new Map<string, { count: number; reset: number }>();

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();
    if (request.path === '/api/health' || request.path === '/api/telegram/webhook' || request.path === '/api/ads/confirm') return true;
    const now = Date.now();
    if (this.entries.size > 10_000) for (const [key, entry] of this.entries) if (entry.reset <= now) this.entries.delete(key);
    if (this.entries.size > 10_000) this.entries.delete(this.entries.keys().next().value!);
    const user = request.telegramUser?.id;
    const key = user ? `user:${user}` : `ip:${request.ip || request.socket?.remoteAddress || 'unknown'}`;
    const configured = Number(user ? process.env.API_RATE_LIMIT || 5 : process.env.PUBLIC_RATE_LIMIT || 30);
    const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : user ? 5 : 30;
    let entry = this.entries.get(key);
    if (!entry || entry.reset <= now) { entry = { count: 0, reset: now + 1000 }; this.entries.set(key, entry); }
    entry.count += 1;
    if (entry.count <= limit) return true;
    response.setHeader('Retry-After', Math.max(1, Math.ceil((entry.reset - now) / 1000)));
    throw new HttpException('Juda ko‘p so‘rov. Bir soniyadan keyin qayta urinib ko‘ring.', HttpStatus.TOO_MANY_REQUESTS);
  }
}
