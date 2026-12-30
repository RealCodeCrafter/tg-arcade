import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Context, Telegraf, Markup } from 'telegraf';
import { ADMIN_TELEGRAM_ID, ArcadeService } from './arcade.service';

const WELCOME_MESSAGE = [
  '🎮 O‘yna Pul Topga xush kelibsiz!',
  '',
  'O‘yin o‘yna, ball yig‘ va har hafta sovrin uchun bellash! 🏆',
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

type AdminUser = { telegramId: string; username: string | null; firstName: string | null };
type AdminWinner = { place: number; score: number; status: string; user: AdminUser };
type AdminWeek = { id: string; startsAt: Date; endsAt: Date; winners: AdminWinner[] };

const adminName = (user: AdminUser) => user.username ? `@${user.username.replace(/^@/, '')}` : `${user.firstName || 'O‘yinchi'} (ID: ${user.telegramId})`;
const adminDate = (date: Date) => new Intl.DateTimeFormat('uz-UZ', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
const adminHome = () => Markup.inlineKeyboard([
  [Markup.button.callback('🏆 Joriy hafta TOP-10', 'admin:top')],
  [Markup.button.callback('📅 Haftalik g‘oliblar', 'admin:history')],
]);
const adminBack = () => [Markup.button.callback('⬅️ Admin menyu', 'admin:home')];
const adminWeekText = (week: AdminWeek) => [
  `🏆 ${adminDate(week.startsAt)} — ${adminDate(week.endsAt)}`,
  '',
  ...(week.winners.length ? week.winners.map((winner) => `${winner.place}. ${adminName(winner.user)} — ${winner.score} ball${winner.status === 'paid' ? ' ✅ Berildi' : ''}`) : ['Bu haftada g‘oliblar yo‘q.']),
].join('\n');

@Injectable()
export class TelegramBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotService.name);
  private bot?: Telegraf;
  constructor(private readonly arcade: ArcadeService) {}

  private isAdmin(context: { from?: { id: number } }) {
    return String(context.from?.id ?? '') === ADMIN_TELEGRAM_ID;
  }

  private async adminReply(context: Context, text: string, keyboard: ReturnType<typeof Markup.inlineKeyboard>, edit = false) {
    if (edit) {
      try { await context.editMessageText(text, keyboard); return; }
      catch (error) {
        if (!(error instanceof Error)) throw error;
        if (/message is not modified/i.test(error.message)) return;
        if (!/message can't be edited|message to edit not found/i.test(error.message)) throw error;
      }
    }
    await context.reply(text, keyboard);
  }

  private async adminHome(context: Context, edit = false) {
    const overview = await this.arcade.adminOverview(context.from?.id);
    const text = [
      '🛡 O‘yna Pul Top — Admin panel',
      '',
      `📅 Joriy hafta: ${adminDate(overview.tournament.startsAt)} — ${adminDate(overview.tournament.endsAt)}`,
      `👥 Jami ro‘yxatdan o‘tgan: ${overview.users}`,
      `🎮 Bu hafta o‘ynagan: ${overview.players}`,
      `⭐ Bu hafta ball olgan: ${overview.scored}`,
      `🕹 Yakunlangan raundlar: ${overview.rounds}`,
      `💯 Haftalik jami ball: ${overview.points}`,
      '',
      'Profilni ko‘rish: /player @username yoki /player TelegramID',
    ].join('\n');
    await this.adminReply(context, text, adminHome(), edit);
  }

  private async adminTop(context: Context, edit = false) {
    const top = await this.arcade.adminTop(context.from?.id);
    const text = ['🏆 Joriy hafta — TOP-10', '', ...(top.length ? top.map((entry, index) => `${index + 1}. ${adminName(entry.user)} — ${entry.score} ball`) : ['Hozircha ball yig‘gan o‘yinchi yo‘q.'])].join('\n');
    const buttons = top.map((entry, index) => [Markup.button.callback(`${index + 1}. ${entry.user.username ? `@${entry.user.username}` : entry.user.firstName || entry.user.telegramId}`, `admin:user:${entry.user.telegramId}`)]);
    buttons.push(adminBack());
    await this.adminReply(context, text, Markup.inlineKeyboard(buttons), edit);
  }

  private async adminHistory(context: Context, edit = false) {
    const history = await this.arcade.adminHistory(context.from?.id);
    const buttons = history.weeks.map((week) => [Markup.button.callback(`${adminDate(week.startsAt)} — ${adminDate(week.endsAt)}`, `admin:week:${week.id}`)]);
    buttons.push(adminBack());
    await this.adminReply(context, ['📅 Haftalik g‘oliblar', '', 'Tugagan haftani tanlang. Joriy hafta g‘oliblari vaqt tugagach aniqlanadi.'].join('\n'), Markup.inlineKeyboard(buttons), edit);
  }

  private async adminWeek(context: Context, id: string, edit = false) {
    const week = await this.arcade.adminWeek(context.from?.id, id);
    if (!week) return this.adminReply(context, 'Bu hafta topilmadi.', Markup.inlineKeyboard([adminBack()]), edit);
    const buttons = week.winners.map((winner) => [Markup.button.callback(`${winner.place}. ${winner.user.username ? `@${winner.user.username}` : winner.user.firstName || winner.user.telegramId}`, `admin:user:${winner.user.telegramId}`)]);
    for (const winner of week.winners.filter((entry) => entry.status !== 'paid')) buttons.push([Markup.button.callback(`✅ ${winner.place}-o‘rin: sovrin berildi`, `admin:pay:${week.id}:${winner.place}`)]);
    buttons.push([Markup.button.callback('⬅️ Haftalar', 'admin:history')], adminBack());
    await this.adminReply(context, adminWeekText(week), Markup.inlineKeyboard(buttons), edit);
  }

  private async adminPlayer(context: Context, query: string, edit = false) {
    const player = await this.arcade.adminPlayer(context.from?.id, query);
    if (!player) return this.adminReply(context, 'O‘yinchi topilmadi.', Markup.inlineKeyboard([adminBack()]), edit);
    const { user, weekly, rounds, last } = player;
    const games = new Map(rounds.map((entry) => [entry.gameSlug, entry._count._all]));
    const text = [
      `👤 ${adminName(user)}`, `Telegram ID: ${user.telegramId}`,
      `⭐ Joriy hafta: ${weekly} ball`, `💯 Jami ball: ${user.totalScore}`,
      `👥 Tasdiqlangan do‘stlar: ${user.verifiedInvites}`,
      `🔪 Pichoq Aylana: ${games.get('tap') ?? 0} raund`,
      `🍉 Meva Kes: ${games.get('memory') ?? 0} raund`,
      `🕒 Oxirgi o‘yin: ${last?.endedAt ? adminDate(last.endedAt) : 'Hali yo‘q'}`,
    ].join('\n');
    await this.adminReply(context, text, Markup.inlineKeyboard([adminBack()]), edit);
  }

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
    this.bot.command('admin', async (context) => {
      if (!this.isAdmin(context)) return context.reply('Bu bo‘lim faqat administrator uchun.');
      await this.adminHome(context);
    });
    this.bot.command('player', async (context) => {
      if (!this.isAdmin(context)) return context.reply('Bu bo‘lim faqat administrator uchun.');
      const query = context.text?.split(/\s+/).slice(1).join(' ') ?? '';
      if (!query) return context.reply('Foydalanuvchi: /player @username yoki /player TelegramID');
      await this.adminPlayer(context, query);
    });
    this.bot.action(/^admin:(.+)$/, async (context) => {
      if (!this.isAdmin(context)) return context.answerCbQuery('Ruxsat yo‘q', { show_alert: true });
      const parts = context.match[1].split(':');
      if (parts[0] === 'home') await this.adminHome(context, true);
      if (parts[0] === 'top') await this.adminTop(context, true);
      if (parts[0] === 'history') await this.adminHistory(context, true);
      if (parts[0] === 'week' && parts[1]) await this.adminWeek(context, parts[1], true);
      if (parts[0] === 'user' && parts[1]) await this.adminPlayer(context, parts[1], true);
      if (parts[0] === 'pay' && parts[1] && parts[2]) {
        const paid = await this.arcade.adminMarkPaid(context.from?.id, parts[1], Number(parts[2]));
        await context.answerCbQuery(paid ? 'Sovrin berildi deb belgilandi.' : 'Bu sovrin allaqachon belgilangan.', { show_alert: true });
        await this.adminWeek(context, parts[1], true);
        return;
      }
      await context.answerCbQuery();
    });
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
