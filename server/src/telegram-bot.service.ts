import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Telegraf, Markup } from 'telegraf';
import { ArcadeService } from './arcade.service';

const WELCOME_MESSAGE = [
  '🎮 O‘yna Pul Topga xush kelibsiz!',
  '',
  'O‘yin o‘yna, ball yig‘ va har hafta sovrin uchun bellash! 🏆',
  '',
  '🔪 Pichoq Aylana — bo‘sh joyga aniq pichoq ot!',
  '🍉 Meva Kes — mevalarni kes, bombaga tegma!',
  '',
  '💰 Haftalik sovrinlar:',
  '🥇 1-o‘rin — 200 000 so‘m',
  '🥈 2-o‘rin — 100 000 so‘m',
  '🥉 3-o‘rin — 1 oylik Telegram Premium',
  '',
  '⭐ Har muvaffaqiyatli harakat — 1 ball. Hafta yakunida eng ko‘p ball yig‘gan 3 o‘yinchi sovrin oladi!',
  '🔄 Har hafta yangi turnir: barcha ballar 0 dan boshlanadi. Har hafta yana yutish imkoniyati bor!',
  '',
  '👇 Hoziroq o‘ynashni boshlang!',
].join('\n');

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
    const botInfo = await this.bot.telegram.getMe();
    const botUsername = process.env.BOT_USERNAME?.replace(/^@/, '') || botInfo.username || 'OynaPulTopBot';
    const botUrl = `https://t.me/${botUsername}`;

    this.bot.start(async (context) => {
      if (context.startPayload) await this.arcade.authenticate(context.from, context.startPayload);
      return hasHttpsHub
        ? context.reply(
            WELCOME_MESSAGE,
            Markup.inlineKeyboard([
              [Markup.button.webApp('O‘yna Pul Topni ochish', publicHubUrlHttps ?? '')],
            ]),
          )
        : context.reply(
            'O‘yna Pul Top local ko‘rinishda ishlayapti. Telegram ichida ochish uchun public HTTPS domen kerak.',
          );
    });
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
    this.bot.command('invite', async (context) => {
      const user = await this.arcade.authenticate(context.from);
      const code = user.id;
      return context.reply(
        'Do‘stingni O‘yna Pul Topga taklif qil:',
        Markup.inlineKeyboard([
          Markup.button.url('Do‘stga yuborish', `https://t.me/share/url?url=${encodeURIComponent(`${botUrl}?start=${code}`)}`),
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
          text: 'O‘yna',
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
