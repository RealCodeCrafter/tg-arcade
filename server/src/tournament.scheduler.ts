import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ArcadeService } from './arcade.service';

@Injectable()
export class TournamentScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TournamentScheduler.name);
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly arcade: ArcadeService) {}

  onModuleInit() {
    void this.tick();
  }

  private async tick() {
    let delay = 60_000;
    try {
      const tournament = await this.arcade.currentTournament(true);
      delay = Math.max(1000, Math.min(60_000, tournament.endsAt.getTime() - Date.now() + 50));
    } catch (error) {
      this.logger.error(`Tournament rollover failed: ${String(error)}`);
    }
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
  }
}
