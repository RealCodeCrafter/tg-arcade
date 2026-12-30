import { BadRequestException, Injectable, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { timingSafeEqual } from 'node:crypto';
import { PrismaService } from './prisma.service';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_POINT_INTERVAL_MS: Record<string, number> = { tap: 150, dodge: 600, memory: 500 };
const MIN_ACTION_INTERVAL_MS = 50;
const REFERRAL_BONUS = 100;
export const ADMIN_TELEGRAM_ID = '5661241603';

@Injectable()
export class ArcadeService {
  constructor(private readonly prisma: PrismaService) {}

  private assertAdmin(telegramId: string | number | undefined) {
    if (String(telegramId ?? '') !== ADMIN_TELEGRAM_ID) throw new ForbiddenException('Admin access required');
  }

  async adminOverview(telegramId: string | number | undefined) {
    this.assertAdmin(telegramId);
    const tournament = await this.ensureCurrentTournament();
    const [users, players, scored, points, rounds] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.gameSession.findMany({ where: { tournamentId: tournament.id, endedAt: { not: null }, isVerified: true }, distinct: ['userId'], select: { userId: true } }),
      this.prisma.weeklyScore.count({ where: { tournamentId: tournament.id, score: { gt: 0 } } }),
      this.prisma.weeklyScore.aggregate({ where: { tournamentId: tournament.id }, _sum: { score: true } }),
      this.prisma.gameSession.count({ where: { tournamentId: tournament.id, endedAt: { not: null } } }),
    ]);
    return { tournament, users, players: players.length, scored, points: points._sum.score ?? 0, rounds };
  }

  async adminTop(telegramId: string | number | undefined) {
    this.assertAdmin(telegramId);
    const tournament = await this.ensureCurrentTournament();
    return this.prisma.weeklyScore.findMany({
      where: { tournamentId: tournament.id, score: { gt: 0 } },
      orderBy: [{ score: 'desc' }, { updatedAt: 'asc' }, { id: 'asc' }],
      take: 10,
      include: { user: { select: { telegramId: true, username: true, firstName: true } } },
    });
  }

  async adminHistory(telegramId: string | number | undefined) {
    this.assertAdmin(telegramId);
    const current = await this.ensureCurrentTournament();
    return this.prisma.tournament.findMany({
      where: { status: 'finished' },
      orderBy: { endsAt: 'desc' },
      take: 8,
      include: { winners: { orderBy: { place: 'asc' }, include: { user: { select: { telegramId: true, username: true, firstName: true } } } } },
    }).then((weeks) => ({ current, weeks }));
  }

  async adminWeek(telegramId: string | number | undefined, id: string) {
    this.assertAdmin(telegramId);
    return this.prisma.tournament.findFirst({
      where: { id, status: 'finished' },
      include: { winners: { orderBy: { place: 'asc' }, include: { user: { select: { telegramId: true, username: true, firstName: true } } } } },
    });
  }

  async adminPlayer(telegramId: string | number | undefined, query: string) {
    this.assertAdmin(telegramId);
    const normalized = query.trim().replace(/^@/, '');
    if (!normalized || normalized.length > 64) return null;
    const tournament = await this.ensureCurrentTournament();
    const user = await this.prisma.user.findFirst({
      where: /^\d+$/.test(normalized) ? { telegramId: normalized } : { username: { equals: normalized, mode: 'insensitive' } },
    });
    if (!user) return null;
    const [weekly, rounds, last] = await Promise.all([
      this.prisma.weeklyScore.findUnique({ where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.id } } }),
      this.prisma.gameSession.groupBy({ by: ['gameSlug'], where: { userId: user.id, endedAt: { not: null } }, _count: { _all: true } }),
      this.prisma.gameSession.findFirst({ where: { userId: user.id, endedAt: { not: null } }, orderBy: { endedAt: 'desc' } }),
    ]);
    return { user, weekly: weekly?.score ?? 0, rounds, last };
  }

  async adminMarkPaid(telegramId: string | number | undefined, tournamentId: string, place: number) {
    this.assertAdmin(telegramId);
    if (![1, 2, 3].includes(place)) throw new BadRequestException('Invalid winner place');
    const result = await this.prisma.tournamentWinner.updateMany({
      where: { tournamentId, place, tournament: { status: 'finished' }, status: { not: 'paid' } },
      data: { status: 'paid', awardedAt: new Date() },
    });
    return result.count > 0;
  }

  async adminRestart(telegramId: string | number | undefined) {
    this.assertAdmin(telegramId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74105291)`;
      const active = await tx.tournament.findFirst({ where: { status: 'active' }, orderBy: { startsAt: 'desc' } });
      const now = new Date();
      if (active) {
        if (active.endsAt <= now) throw new BadRequestException('Vaqti tugagan turnirni avval yakunlang.');
        await tx.tournament.update({ where: { id: active.id }, data: { status: 'cancelled' } });
      }
      return tx.tournament.create({ data: this.tournamentData(now, new Date(now.getTime() + WEEK_MS)) });
    });
  }

  private nextWeekEnd(now: Date) {
    const end = new Date(now);
    end.setUTCHours(16, 0, 0, 0);
    const daysUntilSunday = (7 - end.getUTCDay()) % 7;
    end.setUTCDate(end.getUTCDate() + daysUntilSunday);
    if (end <= now) end.setUTCDate(end.getUTCDate() + 7);
    return end;
  }

  private tournamentData(startsAt: Date, endsAt: Date) {
    return {
      title: 'O‘yna Pul Top',
      startsAt,
      endsAt,
      prizesJson: [
        { place: 1, title: '200 000 sum' },
        { place: 2, title: '100 000 sum' },
        { place: 3, title: 'Telegram Premium' },
      ],
      status: 'active',
    };
  }

  async authenticate(telegramUser: any, startParam?: string) {
    const telegramId = String(telegramUser?.id ?? '');
    if (!telegramId) throw new BadRequestException('Telegram user is missing');

    let invitedById: string | undefined;
    if (startParam) {
      const inviter = await this.prisma.user.findUnique({ where: { id: startParam } });
      if (inviter && inviter.telegramId !== telegramId) invitedById = inviter.id;
    }

    const existing = await this.prisma.user.findUnique({ where: { telegramId } });
    const user = await this.prisma.user.upsert({
      where: { telegramId },
      update: {
        username: telegramUser.username ?? null,
        firstName: telegramUser.first_name ?? null,
        photoUrl: telegramUser.photo_url ?? null,
        ...(existing && !existing.invitedById && invitedById ? { invitedById } : {}),
      },
      create: {
        telegramId,
        username: telegramUser.username ?? null,
        firstName: telegramUser.first_name ?? null,
        photoUrl: telegramUser.photo_url ?? null,
        invitedById,
      },
    });
    const tournament = await this.ensureCurrentTournament();
    const weekly = await this.prisma.weeklyScore.findUnique({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.id } },
    });
    return {
      ...user,
      weeklyScore: weekly?.score ?? 0,
      tournamentId: tournament.id,
    };
  }

  private async ensureCurrentTournament() {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74105291)`;
      const active = await tx.tournament.findFirst({
        where: { status: 'active' },
        orderBy: { startsAt: 'desc' },
      });
      const now = new Date();
      if (active && active.endsAt > now) return active;

      if (active) {
        const top = await tx.weeklyScore.findMany({
          where: { tournamentId: active.id, score: { gt: 0 } },
          orderBy: [{ score: 'desc' }, { updatedAt: 'asc' }, { id: 'asc' }],
          take: 3,
        });
        await tx.tournamentWinner.createMany({
          data: top.map((entry, index) => ({
            tournamentId: active.id, userId: entry.userId, place: index + 1, score: entry.score, status: 'pending_payout',
          })),
          skipDuplicates: true,
        });
        await tx.tournament.update({ where: { id: active.id }, data: { status: 'finished' } });
      }

      if (active) {
        const endsAt = new Date(active.endsAt.getTime() + Math.max(1, Math.floor((now.getTime() - active.endsAt.getTime()) / WEEK_MS) + 1) * WEEK_MS);
        return tx.tournament.create({ data: this.tournamentData(new Date(endsAt.getTime() - WEEK_MS), endsAt) });
      }
      const endsAt = this.nextWeekEnd(now);
      return tx.tournament.create({ data: this.tournamentData(new Date(endsAt.getTime() - WEEK_MS), endsAt) });
    });
  }

  async currentTournament() {
    const tournament = await this.ensureCurrentTournament();
    const previous = await this.prisma.tournament.findFirst({
      where: { status: 'finished' },
      orderBy: { endsAt: 'desc' },
      include: { winners: { include: { user: true }, orderBy: { place: 'asc' } } },
    });
    return {
      ...tournament,
      rolloverNotice: previous && Math.abs(tournament.startsAt.getTime() - previous.endsAt.getTime()) <= 60_000
        && Date.now() - tournament.startsAt.getTime() < 24 * 60 * 60 * 1000
        ? {
            previousTitle: previous.title,
            previousId: previous.id,
            winners: previous.winners.map((winner) => ({
              place: winner.place,
              score: winner.score,
              name: winner.user.firstName || winner.user.username || 'O‘yinchi',
            })),
          }
        : null,
    };
  }

  async leaderboard() {
    const tournament = await this.ensureCurrentTournament();
    const scores = await this.prisma.weeklyScore.findMany({
      where: { tournamentId: tournament.id, score: { gt: 0 } },
      orderBy: [{ score: 'desc' }, { updatedAt: 'asc' }, { id: 'asc' }],
      take: 50,
      include: { user: { select: { id: true, firstName: true, username: true, photoUrl: true, verifiedInvites: true } } },
    });
    return scores.map((entry, index) => ({
      rank: index + 1,
      id: entry.user.id,
      firstName: entry.user.firstName,
      username: entry.user.username,
      photoUrl: entry.user.photoUrl,
      score: entry.score,
      verifiedInvites: entry.user.verifiedInvites,
    }));
  }

  async winners() {
    const tournaments = await this.prisma.tournament.findMany({
      where: { status: 'finished' },
      orderBy: { endsAt: 'desc' },
      include: { winners: { include: { user: true }, orderBy: { place: 'asc' } } },
    });
    return tournaments.map((tournament, index) => ({
      id: tournament.id,
      weekLabel: `${index + 1}-hafta`,
      title: tournament.title,
      startsAt: tournament.startsAt,
      endsAt: tournament.endsAt,
      winners: tournament.winners.map((winner) => ({
        place: winner.place,
        score: winner.score,
        status: winner.status,
        name: winner.user.firstName || winner.user.username || 'O‘yinchi',
        avatar: (winner.user.firstName || winner.user.username || 'P').slice(0, 2).toUpperCase(),
      })),
    }));
  }

  async startGame(telegramUser: any, userId: string | undefined, forwardedFor?: string, slug?: string) {
    const telegramId = String(telegramUser?.id ?? '');
    if (!telegramId) throw new ForbiddenException('Telegram user is missing');
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) throw new ForbiddenException('User is not registered');
    if (userId && userId !== user.id) throw new ForbiddenException('User does not match Telegram account');

    const ipHash = forwardedFor ? createHash('sha256').update(forwardedFor).digest('hex') : null;
    const allowedSlugs = ['tap', 'dodge', 'memory'];
    if (!slug || !allowedSlugs.includes(slug)) throw new BadRequestException('Unknown game slug');
    const tournament = await this.ensureCurrentTournament();
    return this.prisma.gameSession.create({
      data: { userId: user.id, gameSlug: slug, ipHash, tournamentId: tournament.id },
    });
  }

  async finishGame(telegramUser: any, body: {
    sessionId: string;
    score: number;
    durationMs: number;
    actionsCount: number;
    adWatched?: boolean;
  }, slug?: string) {
    const session = await this.prisma.gameSession.findUnique({ where: { id: body.sessionId } });
    if (!session) throw new BadRequestException('Invalid or completed game session');
    if (slug && slug !== session.gameSlug) throw new BadRequestException('Session belongs to another game');

    const telegramId = String(telegramUser?.id ?? '');
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user || session.userId !== user.id) throw new ForbiddenException('Session belongs to another user');
    if (session.endedAt) {
      if (session.score === body.score && session.durationMs === body.durationMs && session.actionsCount === body.actionsCount) {
        return { accepted: session.isVerified, scoreAdded: session.score, sessionId: session.id, alreadySaved: true };
      }
      throw new BadRequestException('Invalid or completed game session');
    }

    if (!Number.isSafeInteger(body.score) || body.score < 0) {
      throw new BadRequestException('Score is outside permitted limits');
    }
    if (!Number.isSafeInteger(body.durationMs) || !Number.isSafeInteger(body.actionsCount) || body.actionsCount < 0
      || body.durationMs < 0 || body.actionsCount > Math.ceil(body.durationMs / MIN_ACTION_INTERVAL_MS) + 10) {
      throw new BadRequestException('Session telemetry is invalid');
    }
    if (body.score > body.actionsCount) throw new BadRequestException('Score exceeds recorded game actions');
    const minPointInterval = MIN_POINT_INTERVAL_MS[session.gameSlug] ?? 600;
    if (body.score > Math.ceil(body.durationMs / minPointInterval) + 2) throw new BadRequestException('Ball tezligi tekshiruvdan o‘tmadi. Qayta urinib ko‘ring.');
    if (body.durationMs > Date.now() - session.startedAt.getTime() + 10_000) {
      throw new BadRequestException('Session duration exceeds elapsed time');
    }

    const verified = body.actionsCount >= 1 && (body.score > 0 || body.durationMs >= 1000);
    const tournament = await this.ensureCurrentTournament();
    if (session.tournamentId && session.tournamentId !== tournament.id
      || !session.tournamentId && session.startedAt < tournament.startsAt) {
      throw new BadRequestException('Turnir tugadi. Yangi haftada o‘yinni qayta boshlang.');
    }
    const scoreAdded = verified ? body.score : 0;
    const alreadySaved = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${user.id}:${session.gameSlug}`}))`;
      const currentSession = await tx.gameSession.findUnique({ where: { id: session.id } });
      if (!currentSession) throw new BadRequestException('Invalid or completed game session');
      if (currentSession.endedAt) {
        if (currentSession.score === scoreAdded && currentSession.durationMs === body.durationMs && currentSession.actionsCount === body.actionsCount) return true;
        throw new BadRequestException('Invalid or completed game session');
      }
      await tx.gameSession.update({
        where: { id: session.id },
        data: {
          endedAt: new Date(),
          score: scoreAdded,
          durationMs: body.durationMs,
          actionsCount: body.actionsCount,
          adWatched: Boolean(body.adWatched),
          isVerified: verified,
        },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { totalScore: { increment: scoreAdded } },
      });
      if (scoreAdded > 0) await tx.weeklyScore.upsert({
        where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.id } },
        create: { tournamentId: tournament.id, userId: user.id, score: scoreAdded },
        update: { score: { increment: scoreAdded } },
      });
      return false;
    });
    if (alreadySaved) return { accepted: verified, scoreAdded, sessionId: session.id, alreadySaved: true };

    if (verified && scoreAdded > 0 && user.invitedById) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;
        const previousVerifiedSessions = await tx.gameSession.count({
          where: { userId: user.id, isVerified: true, score: { gt: 0 }, id: { not: session.id } },
        });
        if (previousVerifiedSessions !== 0) return;
        await tx.user.update({
          where: { id: user.invitedById! },
          data: { verifiedInvites: { increment: 1 }, totalScore: { increment: REFERRAL_BONUS } },
        });
        await tx.weeklyScore.upsert({
          where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.invitedById! } },
          create: { tournamentId: tournament.id, userId: user.invitedById!, score: REFERRAL_BONUS },
          update: { score: { increment: REFERRAL_BONUS } },
        });
      });
    }

    return { accepted: verified, scoreAdded, sessionId: session.id };
  }

  async referral(telegramUser: any) {
    const telegramId = String(telegramUser?.id ?? '');
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) throw new ForbiddenException('User is not registered');

    const invites = await this.prisma.user.findMany({
      where: { invitedById: user.id },
      select: { id: true, firstName: true, username: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return {
      code: user.id,
      verifiedInvites: user.verifiedInvites,
      bonus: REFERRAL_BONUS,
      link: `https://t.me/${process.env.BOT_USERNAME?.replace(/^@/, '') || 'OynaPulTopBot'}?start=${user.id}`,
      invites,
    };
  }

  async rewardAd(telegramUser: any, body: { sessionId: string; provider?: string; done?: boolean; score?: number; durationMs?: number; actionsCount?: number }) {
    if (!body.sessionId) throw new BadRequestException('sessionId is required');
    if (body.provider !== 'adsgram' || body.done !== true) throw new BadRequestException('Reklama to‘liq ko‘rilmagan.');
    const telegramId = String(telegramUser?.id ?? '');
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) throw new ForbiddenException('User is not registered');
    let session = await this.prisma.gameSession.findUnique({ where: { id: body.sessionId } });
    if (!session || session.userId !== user.id) throw new ForbiddenException('Session belongs to another user');
    if (!session.endedAt && Number.isSafeInteger(body.score) && Number.isSafeInteger(body.durationMs) && Number.isSafeInteger(body.actionsCount)) {
      await this.finishGame(telegramUser, { sessionId: body.sessionId, score: body.score!, durationMs: body.durationMs!, actionsCount: body.actionsCount! }, session.gameSlug);
      session = await this.prisma.gameSession.findUnique({ where: { id: body.sessionId } });
    }
    if (!session) throw new BadRequestException('Invalid game session');
    if (!session.endedAt || !session.isVerified || session.score <= 0) throw new BadRequestException('Avval o‘yinni yakunlab ball yig‘ing.');
    if (session.rewardClaimed) return { rewarded: true, bonus: session.score * 9, totalScore: session.score * 10 };
    const tournament = await this.ensureCurrentTournament();
    if (session.tournamentId && session.tournamentId !== tournament.id) throw new BadRequestException('Turnir tugadi.');
    const secret = process.env.ADSGRAM_REWARD_SECRET;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;
      const current = await tx.gameSession.findUnique({ where: { id: session.id } });
      if (!current || current.userId !== user.id) throw new ForbiddenException('Session belongs to another user');
      if (current.rewardClaimed) return { rewarded: true, bonus: current.score * 9, totalScore: current.score * 10 };
      if (secret) {
        const receipt = await tx.adRewardReceipt.findUnique({ where: { telegramId } });
        const valid = receipt && !receipt.consumedAt && receipt.receivedAt.getTime() >= Date.now() - 10 * 60_000;
        if (valid) {
          const claimed = await tx.adRewardReceipt.updateMany({ where: { telegramId, consumedAt: null, receivedAt: receipt.receivedAt }, data: { consumedAt: new Date() } });
          if (claimed.count !== 1 && process.env.ADSGRAM_REQUIRE_CALLBACK === 'true') return { rewarded: false, pending: true };
        } else if (process.env.ADSGRAM_REQUIRE_CALLBACK === 'true') return { rewarded: false, pending: true };
      }
      const bonus = current.score * 9;
      await tx.gameSession.update({ where: { id: current.id }, data: { rewardClaimed: true, adWatched: true } });
      await tx.user.update({ where: { id: user.id }, data: { totalScore: { increment: bonus } } });
      await tx.weeklyScore.upsert({
        where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.id } },
        create: { tournamentId: tournament.id, userId: user.id, score: bonus },
        update: { score: { increment: bonus } },
      });
      return { rewarded: true, bonus, totalScore: current.score * 10 };
    });
  }

  async confirmAdReward(telegramId: string | undefined, secret: string | undefined) {
    const expected = process.env.ADSGRAM_REWARD_SECRET;
    if (!expected || !secret) throw new ForbiddenException('Invalid reward confirmation');
    const actual = Buffer.from(secret);
    const target = Buffer.from(expected);
    if (actual.length !== target.length || !timingSafeEqual(actual, target)) throw new ForbiddenException('Invalid reward confirmation');
    if (!telegramId || !/^\d{1,20}$/.test(telegramId)) throw new BadRequestException('Invalid Telegram ID');
    const existing = await this.prisma.adRewardReceipt.findUnique({ where: { telegramId } });
    if (existing && Date.now() - existing.receivedAt.getTime() < 5000) return { ok: true };
    await this.prisma.adRewardReceipt.upsert({
      where: { telegramId },
      create: { telegramId },
      update: { receivedAt: new Date(), consumedAt: null },
    });
    return { ok: true };
  }
}
