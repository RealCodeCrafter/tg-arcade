import { ArcadeService } from './arcade.service';
import { PrismaService } from './prisma.service';
import { createHmac } from 'node:crypto';
import { fruitKind, proofPayload } from './game-proof';

describe('ArcadeService weekly tournament', () => {
  const now = new Date('2026-12-29T18:00:00.000Z');
  const current = { id: 'current', title: 'O‘yna Pul Top', startsAt: new Date('2026-12-27T16:00:00Z'), endsAt: new Date('2027-01-03T16:00:00Z'), status: 'active' };
  const signed = (sessionId: string, score: number, durationMs: number, slug = 'tap', spacing = 160) => {
    const token = createHmac('sha256', 'secret').update('0').digest('hex');
    const actions = Array.from({ length: score }, (_, index) => ({
      kind: slug === 'tap' ? 'knife' : slug === 'memory' ? fruitKind(token, index) : 'pipe',
      elapsedMs: index * spacing,
      ...(slug === 'tap' ? { angle: index * 15 } : {}),
    }));
    return { sessionId, score, durationMs, actionsCount: score, actions, proof: createHmac('sha256', token).update(proofPayload(sessionId, actions)).digest('hex') };
  };
  const setup = () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      tournament: { findFirst: jest.fn().mockResolvedValue(current), update: jest.fn(), create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'new', ...data })) },
      weeklyScore: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
      tournamentWinner: { createMany: jest.fn().mockResolvedValue({ count: 0 }), findUnique: jest.fn() },
      gameSession: { findUnique: jest.fn().mockResolvedValue({ id: 'session', endedAt: null }), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      user: { update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      adRewardReceipt: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      gameAction: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    };
    const prisma = Object.assign(new PrismaService(), {
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) => typeof callback === 'function' ? callback(tx) : Promise.resolve(callback)),
      tournament: { findFirst: jest.fn().mockResolvedValue(null) },
      tournamentWinner: { findUnique: jest.fn(), updateMany: jest.fn() },
      weeklyScore: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      user: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      gameSession: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    });
    tx.gameSession.findUnique.mockImplementation(() => prisma.gameSession.findUnique());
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
      { tournamentId: 'current', userId: 'a', place: 1, score: 90, status: 'pending_payout', prizeEligible: false },
      { tournamentId: 'current', userId: 'b', place: 2, score: 50, status: 'pending_payout', prizeEligible: false },
      { tournamentId: 'current', userId: 'c', place: 3, score: 20, status: 'pending_payout', prizeEligible: false },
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
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: 'old', startedAt: new Date(now.getTime() - 21000), actionSecret: 'secret', actionIndex: 20 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await expect(service.finishGame({ id: 1 }, signed('session', 20, 20000), 'tap')).rejects.toThrow('Turnir tugadi');
    expect(prisma.gameSession.update).not.toHaveBeenCalled();
  });

  it('awards a completed game only once to the current week', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: current.id, startedAt: new Date(now.getTime() - 21000), actionSecret: 'secret', actionIndex: 20 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, signed('session', 20, 20000), 'tap');
    expect(result).toEqual({ accepted: true, scoreAdded: 20, sessionId: 'session' });
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: { tournamentId: current.id, userId: 'user', score: 20 },
    }));
    tx.gameSession.findUnique.mockResolvedValue({ id: 'session', endedAt: now, actionSecret: 'secret', actionIndex: 20 });
    await expect(service.finishGame({ id: 1 }, signed('session', 20, 20000), 'tap')).rejects.toThrow('completed');
  });

  it('returns the configured Mini App referral link', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'referrer', verifiedInvites: 2 });
    Object.assign(prisma, { user: { ...prisma.user, findMany: jest.fn().mockResolvedValue([]) } });
    const referral = await service.referral({ id: 1 });
    expect(referral.link).toBe('https://t.me/OynaPulTopBot?start=referrer');
    expect(referral.bonus).toBe(1000);
  });

  it('normalizes a unique game name and preserves its display case', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    prisma.user.update.mockResolvedValue({ gameName: 'Champion', gameNameKey: 'champion' });
    expect(await service.updateGameName({ id: 1 }, ' Champion ')).toEqual({ gameName: 'Champion', gameNameKey: 'champion' });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'user' }, data: { gameName: 'Champion', gameNameKey: 'champion' } });
  });

  it('rejects invalid and duplicate game names without overwriting another user', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await expect(service.updateGameName({ id: 1 }, 'a')).rejects.toThrow('3–20');
    await expect(service.updateGameName({ id: 1 }, 'bad name')).rejects.toThrow('3–20');
    prisma.user.update.mockRejectedValue({ code: 'P2002' });
    await expect(service.updateGameName({ id: 1 }, 'champion')).rejects.toThrow('Bu nom band');
  });

  it('allows the same user to retain their own name', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'user', gameName: 'Champion', gameNameKey: 'champion' });
    expect(await service.updateGameName({ id: 1 }, 'CHAMPION')).toEqual({ gameName: 'Champion', gameNameKey: 'champion' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('awards 1000 referral points only after the friend earns a positive score', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'friend', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 0 });
    prisma.user.findUnique.mockResolvedValue({ id: 'friend', invitedById: 'inviter' });
    await service.finishGame({ id: 2 }, { sessionId: 'session', score: 0, durationMs: 1500, actionsCount: 1 }, 'memory');
    expect(tx.gameSession.count).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'inviter' } }));
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session2', userId: 'friend', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 1 });
    tx.gameSession.findUnique.mockResolvedValue({ id: 'session2', endedAt: null, actionSecret: 'secret', actionIndex: 1 });
    await service.finishGame({ id: 2 }, signed('session2', 1, 1500, 'memory'), 'memory');
    expect(tx.gameSession.count).toHaveBeenCalledWith({ where: { userId: 'friend', isVerified: true, score: { gt: 0 }, id: { not: 'session2' } } });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'inviter' }, data: { verifiedInvites: { increment: 1 }, totalScore: { increment: 1000 } } });
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { tournamentId: current.id, userId: 'inviter', score: 1000 } }));
  });

  it('does not cap score when a player continues earning points', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 1000000), actionSecret: 'secret', actionIndex: 900 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, signed('session', 900, 900000, 'memory', 900), 'memory');
    expect(result).toEqual({ accepted: true, scoreAdded: 900, sessionId: 'session' });
    expect(tx.gameSession.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ score: 900 }) }));
    expect(tx.weeklyScore.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { tournamentId: current.id, userId: 'user', score: 900 } }));
  });

  it('accepts a 17-point fruit round with the actual fruit spawn spacing', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 20000), actionSecret: 'secret', actionIndex: 0 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, signed('session', 17, 13000, 'memory', 702), 'memory');
    expect(result).toEqual({ accepted: true, scoreAdded: 17, sessionId: 'session' });
  });

  it('rejects unrealistic scoring pace and scores without matching actions', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 20000), actionSecret: 'secret', actionIndex: 21 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 21, durationMs: 1500, actionsCount: 21 }, 'memory')).rejects.toThrow('verified actions');
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 20, durationMs: 15000, actionsCount: 2 }, 'memory')).rejects.toThrow('Score exceeds recorded');
  });

  it('accepts queued knife throws at their real 160 ms interval', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: current.id, startedAt: new Date(now.getTime() - 3000), actionSecret: 'secret', actionIndex: 8 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, signed('session', 8, 1200), 'tap');
    expect(result).toEqual({ accepted: true, scoreAdded: 8, sessionId: 'session' });
  });

  it('accepts points earned in a very quick round', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 1000), actionSecret: 'secret', actionIndex: 1 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, signed('session', 1, 250, 'memory'), 'memory');
    expect(result).toEqual({ accepted: true, scoreAdded: 1, sessionId: 'session' });
  });

  it('reports an identical retry as already saved without awarding twice', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'tap', endedAt: now, score: 8, durationMs: 2400, actionsCount: 9, isVerified: true, actionSecret: 'secret', actionIndex: 8 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const result = await service.finishGame({ id: 1 }, { sessionId: 'session', score: 8, durationMs: 2400, actionsCount: 9 }, 'tap');
    expect(result).toEqual({ accepted: true, scoreAdded: 8, sessionId: 'session', alreadySaved: true });
    expect(tx.weeklyScore.upsert).not.toHaveBeenCalled();
  });

  it('handles an identical concurrent retry after the transaction lock', async () => {
    const { service, prisma, tx } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 1 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    tx.gameSession.findUnique.mockResolvedValue({ id: 'session', endedAt: now, score: 1, durationMs: 1500, actionsCount: 1, isVerified: true, actionSecret: 'secret', actionIndex: 1 });
    const result = await service.finishGame({ id: 1 }, signed('session', 1, 1500, 'memory'), 'memory');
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

  it('blocks prize payout when the winner has fewer than three verified friends', async () => {
    const { service, prisma } = setup();
    prisma.tournamentWinner.findUnique.mockResolvedValue({ prizeEligible: false });
    await expect(service.adminMarkPaid(5661241603, 'week', 1)).rejects.toThrow('3 ta');
    expect(prisma.tournamentWinner.updateMany).not.toHaveBeenCalled();
  });

  it('restarts an unfinished tournament without finalizing winners', async () => {
    const { service, tx } = setup();
    const next = await service.adminRestart(5661241603);
    expect(tx.tournament.update).toHaveBeenCalledWith({ where: { id: current.id }, data: { status: 'cancelled' } });
    expect(tx.tournamentWinner.createMany).not.toHaveBeenCalled();
    expect(tx.tournament.create).toHaveBeenCalledWith({ data: expect.objectContaining({ startsAt: now, endsAt: new Date(now.getTime() + 7 * 86400000) }) });
    expect(next.status).toBe('active');
  });

  it('does not restart twice for a stale admin confirmation', async () => {
    const { service, tx } = setup();
    const result = await service.adminRestart(5661241603, 'old');
    expect(result).toEqual({ ...current, alreadyRestarted: true });
    expect(tx.tournament.update).not.toHaveBeenCalled();
    expect(tx.tournament.create).not.toHaveBeenCalled();
  });

  it('returns zero for every player after an admin reset even when the old week had points', async () => {
    const { service, prisma, tx } = setup();
    prisma.tournament.findFirst.mockResolvedValue(current);
    prisma.user.findUnique.mockResolvedValue({ id: 'user', telegramId: '1', username: null, firstName: null, photoUrl: null, invitedById: null, totalScore: 369 });
    prisma.weeklyScore.findUnique.mockImplementation(({ where }) => Promise.resolve(where.tournamentId_userId.tournamentId === 'current' ? { score: 369 } : null));
    expect((await service.authenticate({ id: 1 })).weeklyScore).toBe(369);
    const next = await service.adminRestart(5661241603);
    prisma.tournament.findFirst.mockResolvedValue(next);
    expect((await service.authenticate({ id: 1 })).weeklyScore).toBe(0);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('returns zero immediately on the next automatic week even when the cache has not expired', async () => {
    const { service, prisma, tx } = setup();
    prisma.tournament.findFirst.mockResolvedValue(current);
    prisma.user.findUnique.mockResolvedValue({ id: 'user', telegramId: '1', username: null, firstName: null, photoUrl: null, invitedById: null, totalScore: 369 });
    prisma.weeklyScore.findUnique.mockImplementation(({ where }) => Promise.resolve(where.tournamentId_userId.tournamentId === 'current' ? { score: 369 } : null));
    expect((await service.authenticate({ id: 1 })).weeklyScore).toBe(369);
    const expired = { ...current, endsAt: now };
    prisma.tournament.findFirst.mockResolvedValue({ ...expired, winners: [] });
    tx.tournament.findFirst.mockResolvedValue(expired);
    const next = await service.currentTournament(true);
    prisma.tournament.findFirst.mockResolvedValue(next);
    expect(next.id).not.toBe('current');
    expect((await service.authenticate({ id: 1 })).weeklyScore).toBe(0);
  });

  it('invalidates an old leaderboard when another replica restarted the tournament', async () => {
    const { service, prisma } = setup();
    prisma.tournament.findFirst.mockResolvedValue(current);
    prisma.weeklyScore.findMany.mockResolvedValue([]);
    await service.leaderboard();
    const replacement = { ...current, id: 'replacement' };
    prisma.tournament.findFirst.mockResolvedValue(replacement);
    jest.advanceTimersByTime(20_001);
    expect(await service.hubVersion()).toEqual({ id: 'replacement', startsAt: replacement.startsAt, endsAt: replacement.endsAt });
    await service.leaderboard();
    expect(prisma.weeklyScore.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { tournamentId: 'replacement', score: { gt: 0 } } }));
  });

  it('rejects fabricated finish scores even when the payload and timing look valid', async () => {
    const { service, prisma } = setup();
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 0 });
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await expect(service.finishGame({ id: 1 }, { sessionId: 'session', score: 2, durationMs: 0, actionsCount: 2 }, 'memory')).rejects.toThrow('verified actions');
  });

  it('caches public tournament and top ten data and combines them in one Hub response', async () => {
    const { service, prisma } = setup();
    prisma.tournament.findFirst.mockResolvedValue(current);
    prisma.user.findUnique.mockResolvedValue({ id: 'user', telegramId: '1', username: null, firstName: null, photoUrl: null, invitedById: null, verifiedInvites: 0 });
    prisma.weeklyScore.findMany.mockResolvedValue(Array.from({ length: 10 }, (_, index) => ({ userId: `u${index}`, score: 10 - index, user: { id: `u${index}`, firstName: `User ${index}`, verifiedInvites: 0 } })));
    Object.assign(prisma, { tournament: { ...prisma.tournament, findMany: jest.fn().mockResolvedValue([]) } });
    const state = await service.hubState({ id: 1 });
    expect(state.leaderboard).toHaveLength(10);
    expect(state.referral.invited).toBe(0);
    expect(prisma.weeklyScore.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 10 }));
    await service.hubState({ id: 1 });
    expect(prisma.weeklyScore.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.tournament.findFirst).toHaveBeenCalledTimes(3);
    expect(prisma.user.upsert).not.toHaveBeenCalled();
  });

  it('invalidates the leaderboard when a verified round is saved', async () => {
    const { service, prisma } = setup();
    prisma.tournament.findFirst.mockResolvedValue(current);
    prisma.weeklyScore.findMany.mockResolvedValue([]);
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    await service.leaderboard();
    await service.leaderboard();
    expect(prisma.weeklyScore.findMany).toHaveBeenCalledTimes(1);
    prisma.gameSession.findUnique.mockResolvedValue({ id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 0 });
    await service.finishGame({ id: 1 }, signed('session', 1, 300, 'memory'), 'memory');
    await service.leaderboard();
    expect(prisma.weeklyScore.findMany).toHaveBeenCalledTimes(2);
  });

  it('only accepts a session-signed action log and rejects an altered proof', async () => {
    const { service, prisma, tx } = setup();
    const currentSession = { id: 'session', userId: 'user', gameSlug: 'tap', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 0 };
    prisma.gameSession.findUnique.mockResolvedValue(currentSession);
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const body = signed('session', 1, 300);
    await expect(service.finishGame({ id: 1 }, { ...body, proof: '0'.repeat(64) }, 'tap')).rejects.toThrow('Invalid action proof');
    expect(await service.finishGame({ id: 1 }, body, 'tap')).toEqual({ accepted: true, scoreAdded: 1, sessionId: 'session' });
    expect(tx.gameAction.create).not.toHaveBeenCalled();
  });

  it('rejects an unexpected fruit even when the log has a valid signature', async () => {
    const { service, prisma, tx } = setup();
    const token = createHmac('sha256', 'secret').update('0').digest('hex');
    const session = { id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, startedAt: new Date(now.getTime() - 2000), actionSecret: 'secret', actionIndex: 0 };
    prisma.gameSession.findUnique.mockResolvedValue(session);
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const actions = [{ kind: 'orange', elapsedMs: 0 }];
    const body = { sessionId: 'session', score: 1, durationMs: 300, actionsCount: 1, actions, proof: createHmac('sha256', token).update(proofPayload('session', actions)).digest('hex') };
    await expect(service.finishGame({ id: 1 }, body, 'memory')).rejects.toThrow('Invalid fruit action');
    expect(await service.finishGame({ id: 1 }, signed('session', 1, 300, 'memory'), 'memory')).toEqual({ accepted: true, scoreAdded: 1, sessionId: 'session' });
    expect(tx.gameAction.create).not.toHaveBeenCalled();
  });

  it('adds only nine bonus points once for a completed 10x rewarded round', async () => {
    const { service, prisma, tx } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'user' });
    const session = { id: 'session', userId: 'user', gameSlug: 'memory', tournamentId: current.id, endedAt: now, isVerified: true, score: 5, rewardClaimed: false };
    prisma.gameSession.findUnique.mockResolvedValue(session);
    tx.gameSession.findUnique.mockResolvedValue(session);
    tx.adRewardReceipt.findUnique.mockResolvedValue({ telegramId: '1', receivedAt: now, consumedAt: null });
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

  it('blocks an unverified callback when a secret is configured', async () => {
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
      expect(await service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).toEqual({ rewarded: false, pending: true });
    } finally {
      if (previous === undefined) delete process.env.ADSGRAM_REWARD_SECRET;
      else process.env.ADSGRAM_REWARD_SECRET = previous;
      if (strict === undefined) delete process.env.ADSGRAM_REQUIRE_CALLBACK;
      else process.env.ADSGRAM_REQUIRE_CALLBACK = strict;
    }
  });

  it('fails closed in production when server verification is not configured', async () => {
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
      await expect(service.rewardAd({ id: 1 }, { sessionId: 'session', provider: 'adsgram', done: true })).rejects.toThrow('tasdiqlash sozlanmagan');
    } finally {
      if (secret === undefined) delete process.env.ADSGRAM_REWARD_SECRET;
      else process.env.ADSGRAM_REWARD_SECRET = secret;
      if (environment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = environment;
    }
  });
});
