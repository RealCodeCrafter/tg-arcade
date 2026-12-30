import { ArcadeService } from './arcade.service';
import { TelegramBotService } from './telegram-bot.service';

const mockBot = {
  catch: jest.fn(),
  telegram: {
    getMe: jest.fn().mockResolvedValue({ username: 'example_bot' }),
    setMyCommands: jest.fn().mockResolvedValue(true),
    callApi: jest.fn().mockResolvedValue(true),
  },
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

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BOT_TOKEN = 'test-token';
    process.env.PUBLIC_HUB_URL = 'https://example.com';
    delete process.env.BOT_USERNAME;
  });

  afterAll(() => {
    if (originalToken === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = originalToken;
    if (originalUrl === undefined) delete process.env.PUBLIC_HUB_URL;
    else process.env.PUBLIC_HUB_URL = originalUrl;
    if (originalUsername === undefined) delete process.env.BOT_USERNAME;
    else process.env.BOT_USERNAME = originalUsername;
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
    expect(mockBot.action).not.toHaveBeenCalled();
    const message = context.reply.mock.calls[0][0];
    expect(message).toContain('Pichoq Aylana');
    expect(message).toContain('Meva Kes');
    expect(message).toContain('200 000 so‘m');
    expect(message).toContain('100 000 so‘m');
    expect(message).toContain('Telegram Premium');
    expect(message).toContain('0 dan boshlanadi');
    expect(mockBot.telegram.callApi).toHaveBeenCalledWith('setChatMenuButton', {
      menu_button: { type: 'web_app', text: 'O‘yna', web_app: { url: 'https://example.com' } },
    });
  });
});
