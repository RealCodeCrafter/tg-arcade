import { ArcadeService } from './arcade.service';
import { TelegramBotService } from './telegram-bot.service';

const mockBot = {
  catch: jest.fn(),
  telegram: {
    getMe: jest.fn().mockResolvedValue({ username: 'example_bot' }),
    setMyCommands: jest.fn().mockResolvedValue(true),
    callApi: jest.fn().mockResolvedValue(true),
    setWebhook: jest.fn().mockResolvedValue(true),
  },
  handleUpdate: jest.fn().mockResolvedValue(undefined),
  start: jest.fn(),
  help: jest.fn(),
  command: jest.fn(),
  action: jest.fn(),
  launch: jest.fn().mockResolvedValue(undefined),
};

jest.mock('telegraf', () => ({
  ...jest.requireActual('telegraf'),
  Telegraf: jest.fn().mockImplementation(() => mockBot),
}));

describe('Telegram bot buttons', () => {
  const originalToken = process.env.BOT_TOKEN;
  const originalUrl = process.env.PUBLIC_HUB_URL;
  const originalUsername = process.env.BOT_USERNAME;
  const originalMode = process.env.TELEGRAM_MODE;
  const originalWebhook = process.env.TELEGRAM_WEBHOOK_URL;
  const originalDomain = process.env.RAILWAY_PUBLIC_DOMAIN;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BOT_TOKEN = 'test-token';
    process.env.PUBLIC_HUB_URL = 'https://example.com';
    delete process.env.BOT_USERNAME;
    process.env.TELEGRAM_MODE = 'polling';
    delete process.env.TELEGRAM_WEBHOOK_URL;
    delete process.env.RAILWAY_PUBLIC_DOMAIN;
  });

  afterAll(() => {
    if (originalToken === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = originalToken;
    if (originalUrl === undefined) delete process.env.PUBLIC_HUB_URL;
    else process.env.PUBLIC_HUB_URL = originalUrl;
    if (originalUsername === undefined) delete process.env.BOT_USERNAME;
    else process.env.BOT_USERNAME = originalUsername;
    if (originalMode === undefined) delete process.env.TELEGRAM_MODE;
    else process.env.TELEGRAM_MODE = originalMode;
    if (originalWebhook === undefined) delete process.env.TELEGRAM_WEBHOOK_URL;
    else process.env.TELEGRAM_WEBHOOK_URL = originalWebhook;
    if (originalDomain === undefined) delete process.env.RAILWAY_PUBLIC_DOMAIN;
    else process.env.RAILWAY_PUBLIC_DOMAIN = originalDomain;
  });

  it('configures a webhook on Railway instead of launching a second polling instance', async () => {
    process.env.TELEGRAM_MODE = 'webhook';
    process.env.RAILWAY_PUBLIC_DOMAIN = 'backend.up.railway.app';
    const service = new TelegramBotService({} as ArcadeService);
    await service.onModuleInit();
    expect(mockBot.launch).not.toHaveBeenCalled();
    expect(mockBot.telegram.setWebhook).toHaveBeenCalledWith('https://backend.up.railway.app/api/telegram/webhook', { secret_token: expect.any(String) });
    const secret = mockBot.telegram.setWebhook.mock.calls[0][1].secret_token;
    await expect(service.handleWebhook({ update_id: 1 }, 'wrong')).rejects.toThrow('Invalid Telegram webhook secret');
    await service.handleWebhook({ update_id: 1 }, secret);
    expect(mockBot.handleUpdate).toHaveBeenCalledWith({ update_id: 1 });
  });

  it('opens the Telegram Mini App directly when no public Hub URL is configured', async () => {
    delete process.env.PUBLIC_HUB_URL;
    process.env.BOT_USERNAME = 'OynaPulTopBot';
    const service = new TelegramBotService({} as ArcadeService);
    await service.onModuleInit();
    const context = { reply: jest.fn().mockResolvedValue(undefined) };
    await mockBot.start.mock.calls[0][0](context);
    expect(context.reply.mock.calls[0][1].reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/OynaPulTopBot/app');
    expect(context.reply.mock.calls[0][0]).not.toContain('local');
  });

  it('uses the configured new username for bot invite links', async () => {
    process.env.BOT_USERNAME = '@OynaPulTopBot';
    const service = new TelegramBotService({ authenticate: jest.fn().mockResolvedValue({ id: 'friend-code' }) } as unknown as ArcadeService);
    await service.onModuleInit();
    const invite = mockBot.command.mock.calls.find(([name]) => name === 'invite')?.[1];
    const context = { from: { id: 1 }, reply: jest.fn().mockResolvedValue(undefined) };
    await invite(context);
    const button = context.reply.mock.calls[0][1].reply_markup.inline_keyboard[0][0];
    const shared = new URL(button.url);
    expect(shared.searchParams.get('url')).toBe('https://t.me/OynaPulTopBot?start=friend-code');
    expect(shared.searchParams.has('text')).toBe(false);
  });

  it('registers a friend from the bot deep link before opening the app', async () => {
    const authenticate = jest.fn().mockResolvedValue({ id: 'friend' });
    const service = new TelegramBotService({ authenticate } as unknown as ArcadeService);
    await service.onModuleInit();
    const start = mockBot.start.mock.calls[0][0];
    const context = { from: { id: 2 }, startPayload: 'friend-code', reply: jest.fn().mockResolvedValue(undefined) };
    await start(context);
    expect(authenticate).toHaveBeenCalledWith(context.from, 'friend-code');
  });

  it('shows one full-width O‘yna Pul Topni ochish button for /start and shortens the menu button', async () => {
    const service = new TelegramBotService({} as ArcadeService);
    await service.onModuleInit();
    const context = { reply: jest.fn().mockResolvedValue(undefined) };
    const start = mockBot.start.mock.calls[0][0];
    await start(context);
    expect(context.reply).toHaveBeenCalledWith(expect.any(String), {
      reply_markup: { inline_keyboard: [[expect.objectContaining({ text: 'O‘yna Pul Topni ochish', web_app: { url: 'https://example.com' } })]] },
    });
    expect(mockBot.action).toHaveBeenCalledWith(expect.any(RegExp), expect.any(Function));
    const message = context.reply.mock.calls[1][0];
    expect(context.reply.mock.calls[0][0]).toBe('🎮 O‘yna Pul Top');
    expect(context.reply.mock.calls[1]).toHaveLength(1);
    expect(message).not.toContain('Pichoq Aylana');
    expect(message).not.toContain('Meva Kes');
    expect(message).toContain('200 000 so‘m');
    expect(message).toContain('100 000 so‘m');
    expect(message).toContain('Telegram Premium');
    expect(message).not.toContain('Har muvaffaqiyatli harakat');
    expect(message).not.toContain('Har hafta yangi turnir');
    expect(message).toContain('kamida 3 do‘stni taklif qiling.\nHar bir do‘st');
    expect(message).toContain('shu haftada kamida 3 do‘stni taklif qiling');
    expect(message).toContain('kamida 1 ball');
    expect(message).toContain('https://t.me/oynapultop_official');
    expect(mockBot.telegram.callApi).toHaveBeenCalledWith('setChatMenuButton', {
      menu_button: { type: 'web_app', text: 'O‘yna', web_app: { url: 'https://example.com' } },
    });
  });

  it('rejects /admin for other users and displays admin statistics for the owner', async () => {
      const adminOverview = jest.fn().mockResolvedValue({
        tournament: { startsAt: new Date('2026-12-27T16:00:00Z'), endsAt: new Date('2027-01-03T16:00:00Z') },
        users: 42, players: 8, scored: 10, rounds: 25, points: 900,
      });
      const service = new TelegramBotService({ adminOverview } as unknown as ArcadeService);
      await service.onModuleInit();
      const admin = mockBot.command.mock.calls.find(([name]) => name === 'admin')?.[1];
      const denied = { from: { id: 123 }, reply: jest.fn().mockResolvedValue(undefined) };
      await admin(denied);
      expect(denied.reply).toHaveBeenCalledWith('Bu bo‘lim faqat administrator uchun.');
      expect(adminOverview).not.toHaveBeenCalled();
      const owner = { from: { id: 5661241603 }, reply: jest.fn().mockResolvedValue(undefined) };
      await admin(owner);
      expect(adminOverview).toHaveBeenCalledWith(5661241603);
      expect(owner.reply.mock.calls[0][0]).toContain('Bu hafta o‘ynagan: 8');
      expect(owner.reply.mock.calls[0][1].reply_markup.inline_keyboard).toHaveLength(3);
  });

  it('protects admin callbacks and allows owner to inspect a player', async () => {
      const adminPlayer = jest.fn().mockResolvedValue(null);
      const service = new TelegramBotService({ adminPlayer } as unknown as ArcadeService);
      await service.onModuleInit();
      const callback = mockBot.action.mock.calls[0][1];
      const denied = { from: { id: 123 }, match: ['admin:user:456', 'user:456'], answerCbQuery: jest.fn() };
      await callback(denied);
      expect(denied.answerCbQuery).toHaveBeenCalledWith('Ruxsat yo‘q', { show_alert: true });
      expect(adminPlayer).not.toHaveBeenCalled();
      const owner = { from: { id: 5661241603 }, match: ['admin:user:456', 'user:456'], answerCbQuery: jest.fn(), editMessageText: jest.fn() };
      await callback(owner);
      expect(adminPlayer).toHaveBeenCalledWith(5661241603, '456');
      expect(owner.editMessageText).toHaveBeenCalled();
  });

  it('asks for confirmation before restarting a tournament', async () => {
    const adminRestart = jest.fn().mockResolvedValue({});
    const currentTournament = jest.fn().mockResolvedValue({ id: 'current' });
    const service = new TelegramBotService({ adminRestart, currentTournament } as unknown as ArcadeService);
    await service.onModuleInit();
    const callback = mockBot.action.mock.calls[0][1];
    const context = { from: { id: 5661241603 }, match: ['admin:restart', 'restart'], answerCbQuery: jest.fn(), editMessageText: jest.fn() };
    await callback(context);
    expect(adminRestart).not.toHaveBeenCalled();
    expect(context.editMessageText.mock.calls[0][1].reply_markup.inline_keyboard[0][0].callback_data).toBe('admin:restartconfirm:current');
  });

  it('passes the confirmed tournament ID and reports a successful restart', async () => {
    const adminRestart = jest.fn().mockResolvedValue({ id: 'new' });
    const adminOverview = jest.fn().mockResolvedValue({ tournament: { id: 'new', startsAt: new Date(), endsAt: new Date() }, users: 0, players: 0, scored: 0, rounds: 0, points: 0 });
    const service = new TelegramBotService({ adminRestart, adminOverview } as unknown as ArcadeService);
    await service.onModuleInit();
    const callback = mockBot.action.mock.calls[0][1];
    const context = { from: { id: 5661241603 }, match: ['admin:restartconfirm:current', 'restartconfirm:current'], answerCbQuery: jest.fn(), editMessageText: jest.fn() };
    await callback(context);
    expect(adminRestart).toHaveBeenCalledWith(5661241603, 'current');
    expect(context.answerCbQuery).toHaveBeenCalledWith('Yangi turnir boshlandi. Ballar 0 dan!', { show_alert: true });
  });
});
