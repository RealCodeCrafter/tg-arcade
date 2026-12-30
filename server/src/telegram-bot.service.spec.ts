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

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BOT_TOKEN = 'test-token';
    process.env.PUBLIC_HUB_URL = 'https://example.com';
  });

  afterAll(() => {
    if (originalToken === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = originalToken;
    if (originalUrl === undefined) delete process.env.PUBLIC_HUB_URL;
    else process.env.PUBLIC_HUB_URL = originalUrl;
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
    expect(mockBot.telegram.callApi).toHaveBeenCalledWith('setChatMenuButton', {
      menu_button: { type: 'web_app', text: 'O‘yna', web_app: { url: 'https://example.com' } },
    });
  });
});
