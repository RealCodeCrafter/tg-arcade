ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "gameName" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "gameNameKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "User_gameNameKey_key" ON "User"("gameNameKey");
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "referralVerifiedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "referralTournamentId" TEXT;
ALTER TABLE "TournamentWinner" ADD COLUMN IF NOT EXISTS "prizeEligible" BOOLEAN NOT NULL DEFAULT true;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'User_referralTournamentId_fkey') THEN
    ALTER TABLE "User" ADD CONSTRAINT "User_referralTournamentId_fkey" FOREIGN KEY ("referralTournamentId") REFERENCES "Tournament"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
