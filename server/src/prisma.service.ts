import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const value = process.env.DATABASE_URL;
    if (value) {
      const url = new URL(value);
      if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', process.env.DATABASE_POOL_SIZE || '10');
      if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '10');
      super({ datasources: { db: { url: url.toString() } } });
    } else super();
  }

  async onModuleInit() {
    try {
      await this.$connect();
    } catch (error) {
      if (process.env.NODE_ENV === 'production') throw error;
      this.logger.warn(
        `PostgreSQL is unavailable in development. Database endpoints will return connection errors until DATABASE_URL is configured. ${String(error)}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
