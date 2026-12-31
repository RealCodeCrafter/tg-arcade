import { BadRequestException, Injectable, ForbiddenException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { timingSafeEqual } from 'node:crypto';
import { PrismaService } from './prisma.service';
import { GameActionLog, fruitKind, proofPayload } from './game-proof';
import type { Tournament } from '@prisma/client';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_POINT_INTERVAL_MS: Record<string, number> = { tap: 150, dodge: 600, memory: 500 };
const MIN_ACTION_INTERVAL_MS = 50;
const REFERRAL_BONUS = 1000;
const PRIZE_REFERRALS = 3;
const CACHE_MS = 20_000;
const gameNameKey = (name: string) => name.normalize('NFKC').toLocaleLowerCase('en-US');
const validGameName = (name: unknown): string => {
  if (typeof name !== 'string') throw new BadRequestException('O‘yin nomini kiriting.');
  const normalized = name.trim().normalize('NFKC');
  if (!/^[\p{L}\p{N}_-]{3,20}$/u.test(normalized)) throw new BadRequestException('Nom 3–20 belgi bo‘lsin: harf, raqam, _ yoki -.');
  return normalized;
};
export const ADMIN_TELEGRAM_ID = '5661241603';
const actionToken = (secret: string, index: number) => createHmac('sha256', secret).update(String(index)).digest('hex');
const actionKind = (secret: string, index: number) => fruitKind(actionToken(secret, 0), index);
const actionKinds = (secret: string, index: number) => Array.from({ length: 100 }, (_, offset) => actionKind(secret, index + offset));
type FinishBody = { sessionId: string; score: number; durationMs: number; actionsCount: number; adWatched?: boolean; actions?: GameActionLog[]; proof?: string };
type HubState = { user: Awaited<ReturnType<ArcadeService['authenticate']>> & { rank: number }; tournament: Awaited<ReturnType<ArcadeService['currentTournament']>>; leaderboard: Awaited<ReturnType<ArcadeService['leaderboard']>>; winners: Awaited<ReturnType<ArcadeService['winners']>>; referral: { code: string; invited: number; verifiedInvites: number; weeklyVerifiedInvites: number; requiredInvites: number; prizeEligible: boolean; bonus: number; link: string } };

@Injectable()
export class ArcadeService {
  constructor(private readonly prisma: PrismaService) {}
  private readonly cache = new Map<string, { value: unknown; expires: number }>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private tournamentId?: string;

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const saved = this.cache.get(key);
    if (saved && saved.expires > Date.now()) return Promise.resolve(saved.value as T);
    const running = this.pending.get(key);
    if (running) return running as Promise<T>;
    const result = load().then((value) => {
      if (this.pending.get(key) === result) { this.cache.set(key, { value, expires: Date.now() + CACHE_MS }); this.pending.delete(key); }
      return value;
    }, (error) => { if (this.pending.get(key) === result) this.pending.delete(key); throw error; });
    this.pending.set(key, result);
    return result;
  }

  private invalidate(...keys: string[]) {
    for (const key of keys) { this.cache.delete(key); this.pending.delete(key); }
  }

  private noteTournament<T extends Tournament>(tournament: T): T {
    if (this.tournamentId && this.tournamentId !== tournament.id) this.invalidate('current', 'leaderboard', 'winners');
    this.tournamentId = tournament.id;
    return tournament;
  }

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
      include: { user: { select: { telegramId: true, username: true, firstName: true, gameName: true } } },
    });
  }

  async adminHistory(telegramId: string | number | undefined) {
    this.assertAdmin(telegramId);
    const current = await this.ensureCurrentTournament();
    return this.prisma.tournament.findMany({
      where: { status: 'finished' },
      orderBy: { endsAt: 'desc' },
      take: 8,
      include: { winners: { orderBy: { place: 'asc' }, include: { user: { select: { telegramId: true, username: true, firstName: true, gameName: true } } } } },
    }).then((weeks) => ({ current, weeks }));
  }

  async adminWeek(telegramId: string | number | undefined, id: string) {
    this.assertAdmin(telegramId);
    return this.prisma.tournament.findFirst({
      where: { id, status: 'finished' },
      include: { winners: { orderBy: { place: 'asc' }, include: { user: { select: { telegramId: true, username: true, firstName: true, gameName: true } } } } },
    });
  }

  async adminPlayer(telegramId: string | number | undefined, query: string) {
    this.assertAdmin(telegramId);
    const normalized = query.trim().replace(/^@/, '');
    if (!normalized || normalized.length > 64) return null;
    const tournament = await this.ensureCurrentTournament();
    const user = await this.prisma.user.findFirst({
      where: /^\d+$/.test(normalized) ? { telegramId: normalized } : { OR: [{ gameNameKey: gameNameKey(normalized) }, { username: { equals: normalized, mode: 'insensitive' } }] },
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
    const winner = await this.prisma.tournamentWinner.findUnique({ where: { tournamentId_place: { tournamentId, place } }, select: { prizeEligible: true } });
    if (!winner) return false;
    if (!winner.prizeEligible) throw new BadRequestException('Sovrin uchun 3 ta tasdiqlangan do‘st kerak.');
    const result = await this.prisma.tournamentWinner.updateMany({
      where: { tournamentId, place, tournament: { status: 'finished' }, status: { not: 'paid' } },
      data: { status: 'paid', awardedAt: new Date() },
    });
    return result.count > 0;
  }

  async adminRestart(telegramId: string | number | undefined, expectedId?: string) {
    this.assertAdmin(telegramId);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(74105291)`;
      const active = await tx.tournament.findFirst({ where: { status: 'active' }, orderBy: { startsAt: 'desc' } });
      const now = new Date();
      if (expectedId && (!active || active.id !== expectedId)) {
        if (active) return { ...active, alreadyRestarted: true };
        throw new BadRequestException('Joriy hafta topilmadi. Qayta urinib ko‘ring.');
      }
      if (active) {
        if (active.endsAt <= now) throw new BadRequestException('Vaqti tugagan turnirni avval yakunlang.');
        await tx.tournament.update({ where: { id: active.id }, data: { status: 'cancelled' } });
      }
      return tx.tournament.create({ data: this.tournamentData(now, new Date(now.getTime() + WEEK_MS)) });
    });
    this.invalidate('tournament', 'current', 'leaderboard', 'winners');
    return this.noteTournament(result);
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

  async authenticate(telegramUser: any, startParam?: string, tournament?: Tournament) {
    const telegramId = String(telegramUser?.id ?? '');
    if (!telegramId) throw new BadRequestException('Telegram user is missing');

    let invitedById: string | undefined;
    if (startParam) {
      const inviter = await this.prisma.user.findUnique({ where: { id: startParam } });
      if (inviter && inviter.telegramId !== telegramId) invitedById = inviter.id;
    }

    const existing = await this.prisma.user.findUnique({ where: { telegramId } });
    const changed = existing && (existing.username !== (telegramUser.username ?? null) || existing.firstName !== (telegramUser.first_name ?? null) || existing.photoUrl !== (telegramUser.photo_url ?? null) || !existing.invitedById && invitedById);
    const user = existing && !changed ? existing : await this.prisma.user.upsert({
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
    tournament ??= await this.ensureCurrentTournament(true);
    const weekly = await this.prisma.weeklyScore.findUnique({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.id } },
    });
    return {
      ...user,
      weeklyScore: weekly?.score ?? 0,
      tournamentId: tournament.id,
    };
  }

  async updateGameName(telegramUser: any, value: unknown) {
    const telegramId = String(telegramUser?.id ?? '');
    if (!telegramId) throw new ForbiddenException('Telegram user is missing');
    const gameName = validGameName(value);
    const key = gameNameKey(gameName);
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) throw new ForbiddenException('User is not registered');
    if (user.gameNameKey === key) return { gameName: user.gameName, gameNameKey: key };
    try {
      const updated = await this.prisma.user.update({ where: { id: user.id }, data: { gameName, gameNameKey: key } });
      this.invalidate('leaderboard', 'winners', 'current');
      return { gameName: updated.gameName, gameNameKey: updated.gameNameKey };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') throw new ConflictException('Bu nom band. Boshqa nom tanlang.');
      throw error;
    }
  }

  private async ensureCurrentTournament(fresh = false): Promise<Tournament> {
    if (fresh) {
      const active = await this.prisma.tournament.findFirst({ where: { status: 'active' }, orderBy: { startsAt: 'desc' } });
      if (active && active.endsAt > new Date()) {
        this.cache.set('tournament', { value: active, expires: Date.now() + CACHE_MS });
        return this.noteTournament(active);
      }
    } else {
      return this.cached('tournament', () => this.ensureCurrentTournament(true));
    }
    const result = await this.prisma.$transaction(async (tx) => {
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
          include: { user: { select: { id: true } } },
        });
        const eligible = new Set<string>();
        for (const entry of top) {
          if (await tx.user.count({ where: { invitedById: entry.userId, referralTournamentId: active.id, referralVerifiedAt: { not: null } } }) >= PRIZE_REFERRALS) eligible.add(entry.userId);
        }
        await tx.tournamentWinner.createMany({
          data: top.map((entry, index) => ({
            tournamentId: active.id, userId: entry.userId, place: index + 1, score: entry.score, status: 'pending_payout', prizeEligible: eligible.has(entry.userId),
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
    this.invalidate('current', 'leaderboard', 'winners');
    return this.noteTournament(result);
  }

  async hubVersion() {
    const tournament = await this.ensureCurrentTournament(true);
    return { id: tournament.id, startsAt: tournament.startsAt, endsAt: tournament.endsAt };
  }

  async currentTournament(fresh = false) {
    if (fresh) this.invalidate('tournament', 'current');
    return this.cached('current', () => this.loadCurrentTournament());
  }

  private async loadCurrentTournament() {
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
              name: winner.user.gameName || winner.user.firstName || winner.user.username || 'O‘yinchi',
            })),
          }
        : null,
    };
  }

  async leaderboard() {
    return this.cached('leaderboard', () => this.loadLeaderboard());
  }

  async hubState(telegramUser: any, startParam?: string, attempts = 0): Promise<HubState> {
    const active = await this.ensureCurrentTournament(true);
    const [user, tournament, leaderboard, winners] = await Promise.all([
      this.authenticate(telegramUser, startParam, active), this.currentTournament(), this.leaderboard(), this.winners(),
    ]);
    if (tournament.id !== active.id) {
      if (attempts >= 2) throw new ServiceUnavailableException('Turnir yangilanmoqda. Qayta urinib ko‘ring.');
      return this.hubState(telegramUser, startParam, attempts + 1);
    }
    const outside = user.weeklyScore > 0 && !leaderboard.some((entry) => entry.id === user.id);
    const [invited, own, weeklyVerifiedInvites] = await Promise.all([
      this.prisma.user.count({ where: { invitedById: user.id } }),
      outside ? this.prisma.weeklyScore.findUnique({ where: { tournamentId_userId: { tournamentId: tournament.id, userId: user.id } } }) : Promise.resolve(null),
      this.prisma.user.count({ where: { invitedById: user.id, referralTournamentId: tournament.id, referralVerifiedAt: { not: null } } }),
    ]);
    const rank = leaderboard.findIndex((entry) => entry.id === user.id);
    const ahead = own ? await this.prisma.weeklyScore.count({ where: { tournamentId: tournament.id, OR: [
      { score: { gt: own.score } }, { score: own.score, updatedAt: { lt: own.updatedAt } }, { score: own.score, updatedAt: own.updatedAt, id: { lt: own.id } },
    ] } }) : 0;
    const personalRank = rank >= 0 ? rank + 1 : own ? ahead + 1 : 0;
    return {
      user: { ...user, rank: personalRank },
      tournament, leaderboard, winners,
      referral: { code: user.id, invited, verifiedInvites: user.verifiedInvites, weeklyVerifiedInvites, requiredInvites: PRIZE_REFERRALS, prizeEligible: weeklyVerifiedInvites >= PRIZE_REFERRALS, bonus: REFERRAL_BONUS, link: this.referralLink(user.id) },
    };
  }

  private referralLink(id: string) {
    return `https://t.me/${process.env.BOT_USERNAME?.replace(/^@/, '') || 'OynaPulTopBot'}?start=${id}`;
  }

  private async loadLeaderboard() {
    const tournament = await this.ensureCurrentTournament();
    const scores = await this.prisma.weeklyScore.findMany({
      where: { tournamentId: tournament.id, score: { gt: 0 } },
      orderBy: [{ score: 'desc' }, { updatedAt: 'asc' }, { id: 'asc' }],
      take: 10,
      include: { user: { select: { id: true, firstName: true, username: true, gameName: true, photoUrl: true, verifiedInvites: true } } },
    });
    return scores.map((entry, index) => ({
      rank: index + 1,
      id: entry.user.id,
      firstName: entry.user.firstName,
      username: entry.user.username,
      gameName: entry.user.gameName,
      photoUrl: entry.user.photoUrl,
      score: entry.score,
      verifiedInvites: entry.user.verifiedInvites,
    }));
  }

  async winners() {
    return this.cached('winners', () => this.loadWinners());
  }

  private async loadWinners() {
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
        prizeEligible: winner.prizeEligible,
        name: winner.user.gameName || winner.user.firstName || winner.user.username || 'O‘yinchi',
        avatar: (winner.user.gameName || winner.user.firstName || winner.user.username || 'P').slice(0, 2).toUpperCase(),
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
    const tournament = await this.ensureCurrentTournament(true);
    const secret = randomBytes(32).toString('hex');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${user.id}:${slug}`}))`;
      await tx.gameSession.updateMany({ where: { userId: user.id, gameSlug: slug, endedAt: null }, data: { endedAt: new Date() } });
      const session = await tx.gameSession.create({ data: { userId: user.id, gameSlug: slug, ipHash, tournamentId: tournament.id, actionSecret: secret } });
      return { id: session.id, actionToken: actionToken(secret, 0), kinds: slug === 'memory' ? actionKinds(secret, 0) : [] };
    });
  }

  async finishGame(telegramUser: any, body: FinishBody, slug?: string) {
    const session = await this.prisma.gameSession.findUnique({ where: { id: body.sessionId } });
    if (!session) throw new BadRequestException('Invalid or completed game session');
    if (slug && slug !== session.gameSlug) throw new BadRequestException('Session belongs to another game');

    const telegramId = String(telegramUser?.id ?? '');
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user || session.userId !== user.id) throw new ForbiddenException('Session belongs to another user');
    if (!session.actionSecret) throw new BadRequestException('Yangi raund boshlang.');
    if (session.endedAt) {
      if (session.score === body.score && session.actionsCount === body.actionsCount) {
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
    if (body.actions !== undefined || body.proof !== undefined) {
      if (!Array.isArray(body.actions) || body.actions.length !== body.score || body.actionsCount !== body.score || typeof body.proof !== 'string') throw new BadRequestException('Score differs from verified actions');
      const expected = createHmac('sha256', actionToken(session.actionSecret, 0)).update(proofPayload(session.id, body.actions)).digest('hex');
      if (!/^[a-f0-9]{64}$/i.test(body.proof) || !timingSafeEqual(Buffer.from(body.proof), Buffer.from(expected))) throw new BadRequestException('Invalid action proof');
      let previous = 0;
      const knifeAngles = new Map<number, number>();
      for (const [index, action] of body.actions.entries()) {
        if (!action || !Number.isSafeInteger(action.elapsedMs) || action.elapsedMs < previous || action.elapsedMs > body.durationMs) throw new BadRequestException('Invalid action timing');
        if (session.gameSlug === 'memory' && action.kind !== actionKind(session.actionSecret, index)) throw new BadRequestException('Invalid fruit action');
        if (session.gameSlug === 'tap' && (action.kind !== 'knife' || !Number.isFinite(action.angle) || action.angle! < 0 || action.angle! >= 360)) throw new BadRequestException('Invalid knife action');
        if (session.gameSlug === 'tap') {
          const bucket = Math.floor(action.angle!);
          for (let offset = -10; offset <= 10; offset += 1) {
            const earlier = knifeAngles.get((bucket + offset + 360) % 360);
            if (earlier !== undefined && Math.abs((action.angle! - earlier + 540) % 360 - 180) < 10) throw new BadRequestException('Invalid knife collision');
          }
          knifeAngles.set(bucket, action.angle!);
        }
        if (session.gameSlug === 'dodge' && action.kind !== 'pipe') throw new BadRequestException('Invalid pipe action');
        if (index && action.elapsedMs - previous < (session.gameSlug === 'tap' ? 140 : session.gameSlug === 'memory' ? 450 : 600)) throw new BadRequestException('Actions are too fast');
        previous = action.elapsedMs;
      }
    } else if (body.score > 0) throw new BadRequestException('Score differs from verified actions');
    const minPointInterval = MIN_POINT_INTERVAL_MS[session.gameSlug] ?? 600;
    if (body.score > Math.ceil(body.durationMs / minPointInterval) + 1) throw new BadRequestException('Ball tezligi tekshiruvdan o‘tmadi. Qayta urinib ko‘ring.');
    if (body.durationMs > Date.now() - session.startedAt.getTime() + 10_000) {
      throw new BadRequestException('Session duration exceeds elapsed time');
    }

    const verified = body.score > 0;
    const tournament = await this.ensureCurrentTournament(true);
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
        if (currentSession.score === scoreAdded && currentSession.actionsCount === body.actionsCount) return true;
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
          actionIndex: body.score,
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
    this.invalidate('leaderboard');
    if (alreadySaved) return { accepted: verified, scoreAdded, sessionId: session.id, alreadySaved: true };

    if (verified && scoreAdded > 0 && user.invitedById) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;
        const previousVerifiedSessions = await tx.gameSession.count({
          where: { userId: user.id, isVerified: true, score: { gt: 0 }, id: { not: session.id } },
        });
        if (previousVerifiedSessions !== 0) return;
        await tx.user.update({
          where: { id: user.id },
          data: { referralTournamentId: tournament.id, referralVerifiedAt: new Date() },
        });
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
      take: 10,
    });
    const tournament = await this.ensureCurrentTournament(true);
    const weeklyVerifiedInvites = await this.prisma.user.count({ where: { invitedById: user.id, referralTournamentId: tournament.id, referralVerifiedAt: { not: null } } });
    return {
      code: user.id,
      verifiedInvites: user.verifiedInvites,
      weeklyVerifiedInvites,
      requiredInvites: PRIZE_REFERRALS,
      prizeEligible: weeklyVerifiedInvites >= PRIZE_REFERRALS,
      bonus: REFERRAL_BONUS,
      link: this.referralLink(user.id),
      invites,
    };
  }

  async rewardAd(telegramUser: any, body: { sessionId: string; provider?: string; done?: boolean; score?: number; durationMs?: number; actionsCount?: number; actions?: GameActionLog[]; proof?: string }) {
    if (!body.sessionId) throw new BadRequestException('sessionId is required');
    if (body.provider !== 'adsgram' || body.done !== true) throw new BadRequestException('Reklama to‘liq ko‘rilmagan.');
    const telegramId = String(telegramUser?.id ?? '');
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) throw new ForbiddenException('User is not registered');
    let session = await this.prisma.gameSession.findUnique({ where: { id: body.sessionId } });
    if (!session || session.userId !== user.id) throw new ForbiddenException('Session belongs to another user');
    if (!session.endedAt && Number.isSafeInteger(body.score) && Number.isSafeInteger(body.durationMs) && Number.isSafeInteger(body.actionsCount)) {
      await this.finishGame(telegramUser, { sessionId: body.sessionId, score: body.score!, durationMs: body.durationMs!, actionsCount: body.actionsCount!, actions: body.actions, proof: body.proof }, session.gameSlug);
      session = await this.prisma.gameSession.findUnique({ where: { id: body.sessionId } });
    }
    if (!session) throw new BadRequestException('Invalid game session');
    if (!session.endedAt || !session.isVerified || session.score <= 0) throw new BadRequestException('Avval o‘yinni yakunlab ball yig‘ing.');
    if (session.rewardClaimed) return { rewarded: true, bonus: session.score * 9, totalScore: session.score * 10 };
    const tournament = await this.ensureCurrentTournament(true);
    if (session.tournamentId && session.tournamentId !== tournament.id) throw new BadRequestException('Turnir tugadi.');
    const secret = process.env.ADSGRAM_REWARD_SECRET;
    if (process.env.NODE_ENV === 'production' && (!secret || secret === 'replace_with_your_adsgram_reward_secret')) throw new BadRequestException('Reklama tasdiqlash sozlanmagan.');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;
      const current = await tx.gameSession.findUnique({ where: { id: session.id } });
      if (!current || current.userId !== user.id) throw new ForbiddenException('Session belongs to another user');
      if (current.rewardClaimed) return { rewarded: true, bonus: current.score * 9, totalScore: current.score * 10 };
      if (secret) {
        const receipt = await tx.adRewardReceipt.findUnique({ where: { telegramId } });
        const valid = receipt && !receipt.consumedAt && receipt.receivedAt.getTime() >= Date.now() - 10 * 60_000;
        if (valid) {
          const claimed = await tx.adRewardReceipt.updateMany({ where: { telegramId, consumedAt: null, receivedAt: receipt.receivedAt }, data: { consumedAt: new Date() } });
          if (claimed.count !== 1) return { rewarded: false, pending: true };
        } else return { rewarded: false, pending: true };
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
    if (result.rewarded) this.invalidate('leaderboard');
    return result;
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
