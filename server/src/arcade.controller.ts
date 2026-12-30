import { Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ArcadeService } from './arcade.service';
import { Public, TelegramAuthGuard } from './telegram-auth.guard';

@Controller('api')
@UseGuards(TelegramAuthGuard)
export class ArcadeController {
  constructor(private readonly arcade: ArcadeService) {}

  @Get('health')
  @Public()
  health() {
    return { ok: true, service: 'tg-arcade', timestamp: new Date().toISOString() };
  }

  @Post('auth')
  auth(@Req() req: any, @Body() body: { startParam?: string }) {
    return this.arcade.authenticate(req.telegramUser, body.startParam);
  }

  @Get('tournament')
  @Public()
  tournament() {
    return this.arcade.currentTournament();
  }

  @Get('leaderboard')
  @Public()
  leaderboard() {
    return this.arcade.leaderboard();
  }

  @Get('winners')
  @Public()
  winners() {
    return this.arcade.winners();
  }

  @Post('games/:slug/start')
  start(@Req() req: any, @Headers('x-forwarded-for') forwardedFor: string | undefined, @Body() body: { userId?: string }, @Param('slug') slug: string) {
    return this.arcade.startGame(req.telegramUser, body.userId, forwardedFor, slug);
  }

  @Post('games/:slug/finish')
  finish(
    @Req() req: any,
    @Body() body: { sessionId: string; score: number; durationMs: number; actionsCount: number; adWatched?: boolean },
    @Param('slug') slug: string,
  ) {
    return this.arcade.finishGame(req.telegramUser, body, slug);
  }

  @Get('referral')
  referral(@Req() req: any) {
    return this.arcade.referral(req.telegramUser);
  }

  @Post('ads/reward')
  reward(@Req() req: any, @Body() body: { sessionId: string; provider?: string; done?: boolean; score?: number; durationMs?: number; actionsCount?: number }) {
    return this.arcade.rewardAd(req.telegramUser, body);
  }

  @Get('ads/confirm')
  @Public()
  confirmAd(@Query('userId') userId: string | undefined, @Query('secret') secret: string | undefined) {
    return this.arcade.confirmAdReward(userId, secret);
  }
}
