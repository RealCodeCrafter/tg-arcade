import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ArcadeController } from './arcade.controller';
import { ArcadeService } from './arcade.service';
import { PrismaService } from './prisma.service';
import { TelegramAuthGuard } from './telegram-auth.guard';
import { TelegramBotService } from './telegram-bot.service';
import { TournamentScheduler } from './tournament.scheduler';
import { TelegramWebhookController } from './telegram-webhook.controller';
import { ApiRateLimitGuard } from './rate-limit.guard';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [ArcadeController, TelegramWebhookController],
  providers: [ArcadeService, PrismaService, TelegramAuthGuard, TelegramBotService, TournamentScheduler, ApiRateLimitGuard],
})
export class AppModule {}
