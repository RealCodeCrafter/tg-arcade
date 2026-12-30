import { ArcadeService } from './arcade.service';
import { PrismaService } from './prisma.service';

describe('ArcadeService weekly tournament', () => {
  const now = new Date('2026-12-29T18:00:00.000Z');
  const current = { id: 'current', title: 'O‘yna Pul Top', startsAt: new Date('2026-12-27T16:00:00Z'), endsAt: new Date('2027-01-03T16:00:00Z'), status: 'active' };
  const setup = () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      tournament: { findFirst: jest.fn().mockResolvedValue(current), update: jest.fn(), create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'new', ...data })) },
      weeklyScore: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
      tournamentWinner: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      gameSession: { findUnique: jest.fn().mockResolvedValue({ id: 'session', endedAt: null }), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      user: { update: jest.fn() },
      adRewardReceipt: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = Object.assign(new PrismaService(), {
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) => typeof callback === 'function' ? callback(tx) : Promise.resolve(callback)),
      tournament: { findFirst: jest.fn().mockResolvedValue(null) },
      weeklyScore: { findMany: jest.fn(), findUnique: jest.fn() },
      user: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn() },
      gameSession: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    });
    return { service: new ArcadeService(prisma), prisma, tx };
  };

  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(now); });
  afterEach(() => { jest.useRealTimers(); });

  it('does not finalize an active week and does not announce historical winners', async () => {
    const { service, prisma, tx } = setup();
    prisma.tournament.findFirst.mockResolvedValue({ id: 'history', endsAt: new Date(current.startsAt.getTime() - 6 * 60_000), winners: [] });
    const result = await service.currentTournament();
    expect(result.id).toBe('current');
    expect(result.rolloverNotice).toBeNull();
    expect(tx.tournamentWinner.createMany).not.toHaveBeenCalled();
  });

  it('finalizes the top three at the deadline and creates exactly seven days', async () => {
    const { service, tx } = setup();
    const expired = { ...current, endsAt: now };
    tx.tournament.findFirst.mockResolvedValue(expired);
    tx.weeklyScore.findMany.mockResolvedValue([{ userId: 'a', score: 90 }, { userId: 'b', score: 50 }, { userId: 'c', score: 20 }]);
    const result = await service.currentTournament();
    expect(tx.weeklyScore.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tournamentId: 'current', score: { gt: 0 } } }));
    expect(tx.tournamentWinner.createMany).toHaveBeenCalledWith({ skipDuplicates: true, data: [
      { tournamentId: 'current', userId: 'a', place: 1, score: 90, status: 'pending_payout' },
      { tournamentId: 'current', userId: 'b', place: 2, score: 50, status: 'pending_payout' },
      { tournamentId: 'current', userId: 'c', place: 3, score: 20, status: 'pending_payout' },
    ] });
    expect(tx.tournament.update).toHaveBeenCalledWith({ where: { id: 'current' }, data: { status: 'finished' } });
    expect(result.startsAt).toEqual(now);
    expect(result.endsAt.getTime() - result.startsAt.getTime()).toBe(7 * 86400000);
  });

  it('anchors a first tournament to Sunday 21:00 Uzbekistan time', async () => {
    const { service, tx } = setup();
    tx.tournament.findFirst.mockResolvedValue(null);
    const result = await service.currentTournament();
    expect(result.endsAt.toISOString()).toBe('2027-01-03T16:00:00.000Z');
    expect(result.endsAt.getTime() - result.startsAt.getTime()).toBe(7 * 86400000);
  });

  it('does not move a session from an expired week into the current week', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: 'old', startedAt: new Date(now.getTime() - 21000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 20, durationMs: 20000, actionsCount: 20 }, 'tap')).rejects.toThrow('Turnir tugadi');
    expect(prisma.gameSession.update).not.toHaveBeenCalled();
  });

  it('awards a completed game only once to the current week', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: current.id, startedAt: new Date(now.getTime() - 21000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 20, durationMs: 20000, actionsCount: 20 }, 'tap');
    expect(result).toEqual({ accepted: true, scoreAdded: 20, sessionId: 'session' });
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: { tournamentId: current.id, userId: 'user', score: 20 },
    }));
    tx.gameSession.findUnique.mockResolvedValue({ id: 'session', endedAt: now });
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 20, durationMs: 20000, actionsCount: 20 }, 'tap')).rejects.toThrow('completed');
  });

  it('returns the configured Mini App referral link', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'referrer', verifiedInvites: 2 });
    Object.assign(prisma, { user: { ...prisma.user, findMany: jest.fn().mockResolvedValue([]) } });
    const referral = await service.referral({ id: 1 });
    expect(referral.link).toBe('https://t.me/OynaPulTopBot?start=referrer');
    expect(referral.bonus).toBe(100);
  });

  it('awards 100 referral points only after the friend earns a positive score', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'friend', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'friend', invitedById: 'inviter' });
    await service.finishGame({ id: 2 }, { sessionId: 'session', score: 0, durationMs: 1500, actionsCount: 1 }, 'memory');
    expect(tx.gameSession.count).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'inviter' } }));
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session2', userId: 'friend', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000) });
    tx.gameSession.findUnique.mockResolvedValue({ id: 'session2', endedAt: null });
    await service.finishGame({ id: 2 }, { sessionId: 'session2', score: 1, durationMs: 1500, actionsCount: 1 }, 'memory');
    expect(tx.gameSession.count).toHaveBeenCalledWith({ where: { userId: 'friend', isVerified: true, score: { gt: 0 }, id: { not: 'session2' } } });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'inviter' }, data: { verifiedInvites: { increment: 1 }, totalScore: { increment: 100 } } });
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { tournamentId: current.id, userId: 'inviter', score: 100 } }));
  });

  it('does not cap score when a player continues earning points', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 1000000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 900, durationMs: 900000, actionsCount: 900 }, 'memory');
    expect(result).toEqual({ accepted: true, scoreAdded: 900, sessionId: 'session' });
    expect(tx.gameSession.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ score: 900 }) }));
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { tournamentId: current.id, userId: 'user', score: 900 } }));
  });

  it('rejects unrealistic scoring pace and scores without matching actions', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 20000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 21, durationMs: 1500, actionsCount: 21 }, 'memory')).rejects.toThrow('Ball tezligi');
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 20, durationMs: 15000, actionsCount: 2 }, 'memory')).rejects.toThrow('Score exceeds recorded');
  });

  it('accepts queued knife throws at their real 160 ms interval', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: current.id, startedAt: new Date(now.getTime() - 3000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 8, durationMs: 1200, actionsCount: 9 }, 'tap');
    expect(result).toEqual({ accepted: true, scoreAdded: 8, sessionId: 'session' });
  });

  it('accepts points earned in a very quick round', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 1000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 1, durationMs: 250, actionsCount: 1 }, 'memory');
    expect(result).toEqual({ accepted: true, scoreAdded: 1, sessionId: 'session' });
  });

  it('reports an identical retry as already saved without awarding twice', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', endedAt: now, score: 8, durationMs: 2400, actionsCount: 9, isVerified: true });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 8, durationMs: 2400, actionsCount: 9 }, 'tap');
    expect(result).toEqual({ accepted: true, scoreAdded: 8, sessionId: 'session', alreadySaved: true });
    expect(tx.weeklyScore.upsert).not.toHaveBeenCalled();
  });

  it('handles an identical concurrent retry after the transaction lock', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000) });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    tx.gameSession.findUnique.mockResolvedValue({ id: 'session', endedAt: now, score: 1, durationMs: 1500, actionsCount: 1, isVerified: true });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 1, durationMs: 1500, actionsCount: 1 }, 'memory');
    expect(result).toEqual({ accepted: true, scoreAdded: 1, sessionId: 'session', alreadySaved: true });
    expect(tx.weeklyScore.upsert).not.toHaveBeenCalled();
  });

  it('labels the most recently finished week as 1-hafta', async () => {
    const { service, prisma } = setup();
    Object.assign(prisma, { tournament: { ...prisma.tournament, findMany: jest.fn().mockResolvedValue([
      { id: 'latest', endsAt: now, winners: [] },
      { id: 'older', endsAt: new Date(now.getTime() - 7 * 86400000), winners: [] },
    ]) } });
    expect((await service.winners()).map((week) => week.weekLabel)).toEqual(['1-hafta', '2-hafta']);
  });

  it('restricts admin reports to the owner', async () => {
    const { service } = setup();
    await expect(service.adminOverview(123)).rejects.toThrow('Admin access required');
    await expect(service.adminTop(123)).rejects.toThrow('Admin access required');
    await expect(service.adminMarkPaid(123, 'week', 1)).rejects.toThrow('Admin access required');
  });

  it('restarts an unfinished tournament without finalizing winners', async () => {
    const { service, tx } = setup();
    const next = await service.adminRestart(5661241603);
    expect(tx.tournament.update).toHaveBeenCalledWith({ where: { id: current.id }, data: { status: 'cancelled' } });
    expect(tx.tournamentWinner.createMany).not.toHaveBeenCalled();
    expect(tx.tournament.create).toHaveBeenCalledWith({ data: expect.objectContaining({ startsAt: now, endsAt: new Date(now.getTime() + 7 * 86400000) }) });
    expect(next.status).toBe('active');
  });

  it('adds only nine bonus points once for a completed 10x rewarded round', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const session = { id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, endedAt: now, isVerified: true, score: 5, rewardClaimed: false };
    prisma.gameSession.findUnique.mockResolvedValue(session);
    tx.gameSession.findUnique.mockResolvedValue(session);
    const result = await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true });
    expect(result).toEqual({ rewarded: true, bonus: 45, totalScore: 50 });
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { tournamentId: current.id, userId: 'user', score: 45 } }));
    prisma.gameSession.findUnique.mockResolvedValue({ ...session, rewardClaimed: true });
    expect(await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).toEqual({ rewarded: true, bonus: 45, totalScore: 50 });
    expect(tx.weeklyScore.upsert).toHaveBeenCalledTimes(1);
  });

  it('does not award an unfinished ad or a session without points', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', endedAt: now, isVerified: true, score: 0 });
    await expect(service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: false })).rejects.toThrow('to‘liq');
    await expect(service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).rejects.toThrow('ball');
  });

  it('requires an AdsGram receipt when a reward secret is configured', async () => {
    const { service, prisma, tx } = setup();
    const previous = process.env.ADSGRAM_REWARD_SECRET;
    const strict = process.env.ADSGRAM_REQUIRE_CALLBACK;
    process.env.ADSGRAM_REWARD_SECRET = 'test-secret';
    process.env.ADSGRAM_REQUIRE_CALLBACK = 'true';
    try {
      prisma.user.findUnique.mockResolvedValue({ id: 'user' });
      const session = { id: 'session', userId: 'user', tournamentId: current.id, endedAt: now, isVerified: true, score: 5, rewardClaimed: false };
      prisma.gameSession.findUnique.mockResolvedValue(session);
      tx.gameSession.findUnique.mockResolvedValue(session);
      tx.adRewardReceipt.findUnique.mockResolvedValue(null);
      expect(await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).toEqual({ rewarded: false, pending: true });
      tx.adRewardReceipt.findUnique.mockResolvedValue({ telegramId: '1', receivedAt: now, consumedAt: null });
      expect(await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).toEqual({ rewarded: true, bonus: 45, totalScore: 50 });
    } finally {
      if (previous === undefined) delete process.env.ADSGRAM_REWARD_SECRET;
      else process.env.ADSGRAM_REWARD_SECRET = previous;
      if (strict === undefined) delete process.env.ADSGRAM_REQUIRE_CALLBACK;
      else process.env.ADSGRAM_REQUIRE_CALLBACK = strict;
    }
  });

  it('does not block a second game when an optional AdsGram callback is missing', async () => {
    const { service, prisma, tx } = setup();
    const previous = process.env.ADSGRAM_REWARD_SECRET;
    const strict = process.env.ADSGRAM_REQUIRE_CALLBACK;
    process.env.ADSGRAM_REWARD_SECRET = 'test-secret';
    delete process.env.ADSGRAM_REQUIRE_CALLBACK;
    try {
      prisma.user.findUnique.mockResolvedValue({ id: 'user' });
      const session = { id: 'session', userId: 'user', tournamentId: current.id, endedAt: now, isVerified: true, score: 5, rewardClaimed: false };
      prisma.gameSession.findUnique.mockResolvedValue(session);
      tx.gameSession.findUnique.mockResolvedValue(session);
      tx.adRewardReceipt.findUnique.mockResolvedValue({ telegramId: '1', receivedAt: now, consumedAt: now });
      expect(await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).toEqual({ rewarded: true, bonus: 45, totalScore: 50 });
    } finally {
      if (previous === undefined) delete process.env.ADSGRAM_REWARD_SECRET;
      else process.env.ADSGRAM_REWARD_SECRET = previous;
      if (strict === undefined) delete process.env.ADSGRAM_REQUIRE_CALLBACK;
      else process.env.ADSGRAM_REQUIRE_CALLBACK = strict;
    }
  });

  it('accepts an SDK completion in production when optional server verification is not configured', async () => {
    const { service, prisma, tx } = setup();
    const secret = process.env.ADSGRAM_REWARD_SECRET;
    const environment = process.env.NODE_ENV;
    delete process.env.ADSGRAM_REWARD_SECRET;
    process.env.NODE_ENV = 'production';
    try {
      prisma.user.findUnique.mockResolvedValue({ id: 'user' });
      const session = { id: 'session', userId: 'user', tournamentId: current.id, endedAt: now, isVerified: true, score: 15, rewardClaimed: false };
      prisma.gameSession.findUnique.mockResolvedValue(session);
      tx.gameSession.findUnique.mockResolvedValue(session);
      expect(await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).toEqual({ rewarded: true, bonus: 135, totalScore: 150 });
    } finally {
      if (secret === undefined) delete process.env.ADSGRAM_REWARD_SECRET;
      else process.env.ADSGRAM_REWARD_SECRET = secret;
      if (environment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = environment;
    }
  });
});
