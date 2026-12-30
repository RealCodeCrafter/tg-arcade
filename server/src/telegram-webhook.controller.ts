import { Body, Controller, Headers, Post } from '@nestjs/common';
import { Public } from './telegram-auth.guard';
import { TelegramBotService } from './telegram-bot.service';

@Controller('api/telegram')
export class TelegramWebhookController {
  constructor(private readonly bot: TelegramBotService) {}

  @Post('webhook')
  @Public()
  async webhook(@Body() update: Parameters<TelegramBotService['handleWebhook']>[0], @Headers('x-telegram-bot-api-secret-token') secret?: string) {
    await this.bot.handleWebhook(update, secret);
    return { ok: true };
  }
}
