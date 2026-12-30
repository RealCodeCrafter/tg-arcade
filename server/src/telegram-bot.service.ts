import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Telegraf, Markup } from 'telegraf';
import { ArcadeService } from './arcade.service';

@Injectable()
export class TelegramBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotService.name);
  private bot?: Telegraf;
  constructor(private readonly arcade: ArcadeService) {}

  async onModuleInit() {
    const token = process.env.BOT_TOKEN;
    if (!token || token === 'replace_with_your_telegram_bot_token') {
      this.logger.warn('BOT_TOKEN is not configured; Telegram bot polling is disabled');
      return;
    }

    this.bot = new Telegraf(token);
    this.bot.catch((error, context) => {
      this.logger.error(`Telegram bot update failed: ${String(error)}`);
      void context.reply('Bot is running. Local Mini App requires a public HTTPS URL.');
    });

    const publicHubUrl = process.env.PUBLIC_HUB_URL?.trim();
    const publicHubUrlHttps = publicHubUrl && /^https:\/\/.+/i.test(publicHubUrl) ? publicHubUrl : null;
    const hasHttpsHub = publicHubUrlHttps !== null;
    const botUsername = (await this.bot.telegram.getMe()).username ?? 'talentai_recruit_bot';
    const miniAppUrl = `https://t.me/${botUsername}/${process.env.TELEGRAM_MINI_APP || 'app'}`;

    this.bot.start((context) =>
      hasHttpsHub
        ? context.reply(
            'O‘yna Pul Topga xush kelibsiz! O‘yin o‘yna, ball yig‘, sovrin yut.',
            Markup.inlineKeyboard([
              Markup.button.webApp('O‘yna Pul Topni ochish', publicHubUrlHttps ?? ''),
              Markup.button.callback('Ranking', 'ranking'),
            ]),
          )
        : context.reply(
            'O‘yna Pul Top local ko‘rinishda ishlayapti. Telegram ichida ochish uchun public HTTPS domen kerak.',
            Markup.inlineKeyboard([Markup.button.callback('Ranking', 'ranking')]),
          ),
    );
    this.bot.help((context) => context.reply('/play — o‘yinlar, /invite — do‘stlarni taklif qilish.'));
    this.bot.command('play', (context) =>
      hasHttpsHub
        ? context.reply(
            'Qaysi o‘yinni o‘ynaymiz?',
            Markup.inlineKeyboard([
              Markup.button.webApp('O‘yinlarni ochish', publicHubUrlHttps ?? ''),
            ]),
          )
        : context.reply('O‘yna Pul Top o‘yinlari local ko‘rinishda: http://localhost:5173'),
    );
    this.bot.action('ranking', (context) => context.reply('Haftalik reyting O‘yna Pul Top ichida mavjud.'));

    this.bot.command('invite', async (context) => {
      const user = await this.arcade.authenticate(context.from);
      const code = user.id;
      return context.reply(
        'Do‘stingni O‘yna Pul Topga taklif qil:',
        Markup.inlineKeyboard([
          Markup.button.url('Do‘stga yuborish', `https://t.me/share/url?url=${encodeURIComponent(`${miniAppUrl}?startapp=${code}`)}&text=${encodeURIComponent('O‘yna Pul Topga qo‘shil — o‘yin o‘yna, ball yig‘, sovrin yut!')}`),
        ]),
      );
    });

    await this.bot.telegram.setMyCommands([
      { command: 'start', description: 'O‘yna Pul Topni ochish' },
      { command: 'play', description: 'O‘yna Pul Top o‘yinlarini ko‘rish' },
      { command: 'invite', description: 'Do‘stlarni O‘yna Pul Topga taklif qilish' },
      { command: 'help', description: 'Get help' },
    ]);

    if (hasHttpsHub) {
      await this.bot.telegram.callApi('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'O‘yna Pul Top',
          web_app: { url: publicHubUrlHttps },
        },
      });
      this.logger.log('Telegram Menu Button configured');
    }

    void this.bot
      .launch({ dropPendingUpdates: true })
      .then(() => this.logger.log('Telegram bot polling started'))
      .catch((error) => this.logger.error(`Telegram bot polling failed: ${String(error)}`));
  }

  async onModuleDestroy() {
    this.bot?.stop('NestJS application shutdown');
  }
}
