# TG Arcade

Telegram Mini App arcade platform with a NestJS/PostgreSQL backend and three React/Vite games.

## Projects

- `hub/`: premium tournament, ranking, referral and game launcher
- `games/game-1-tap/`: Pichoq Aylana
- `games/game-2-dodge/`: Qush Uchar
- `games/game-3-memory/`: Meva Kes
- `server/`: NestJS API, Telegram auth, Prisma and PostgreSQL
- `deploy/`: Docker, PM2 and Nginx configuration

## Local setup

1. Copy `server/.env.example` to `server/.env`.
2. Set `POSTGRES_PASSWORD` in your shell to a local password, then start PostgreSQL: `docker compose -f deploy/docker-compose.yml up -d postgres`.
3. Apply the schema: `cd server && npx prisma db push`
4. Start the backend: `npm run dev:server`
5. Start frontends: `npm run dev:hub`, `npm run dev:tap`, `npm run dev:dodge`, `npm run dev:memory`

## Weekly tournament and sharing

- The tournament resets at Sunday 21:00 in Uzbekistan (16:00 UTC); the next tournament lasts exactly seven days.
- The backend checks the deadline automatically, including when no user has the Hub open; API requests also perform rollover safely if the backend was offline.
- Only positive, verified game scores enter the weekly leaderboard. Winners are finalized at the deadline, not before it. Scores from a session started in an expired week are rejected instead of moving into the new week.
- All three games award 1 point per successful action (fruit, knife or pipe), with no round or weekly score cap. Knife attempts and pipe opportunities are paced at 900 ms; fruit spawns are paced to account for bombs. Referral bonuses are separate.
- A verified referral earns 1,000 points once per invited user, only after that user finishes a game and earns at least 1 point. Existing verified referrals are not retroactively increased.
- Prize payout requires three friends who first qualify in the same tournament week. The leaderboard is not restricted by this rule; if a TOP-3 player does not meet it, their place remains visible but payout is blocked and no replacement winner is selected.
- Profile users can choose a unique 3–20 character game name (letters, numbers, `_` or `-`). Names are case-insensitive, shown on the leaderboard and in winner history; Telegram usernames remain separate.
- Telegram `/admin` is restricted to Telegram ID `5661241603`. It includes weekly participation, TOP-10, winner history, player lookup (`/player @username` or `/player TelegramID`), manual winner payout confirmation, and a confirmed reset for an unfinished tournament without adding it to winner history.
- Games record successful actions locally and submit one signed action log at round end. The backend verifies the session-issued HMAC, action timing and expected fruits, then computes the score. The Hub combines its data in `/api/hub/state`, refreshes every 60 seconds while visible, checks `/api/hub/version` every 15 seconds for an admin restart, and shows the top 10.
- Public tournament, leaderboard and winner data use a 20-second in-process cache. The tournament is read without a database lock unless it is missing or expired; writes and admin resets invalidate local leaderboard data. Each replica has its own cache.
- Configure `BOT_USERNAME` and `TELEGRAM_MINI_APP` in `server/.env` for the Telegram referral link. Telegram sharing opens its native contact/chat picker; a public HTTPS Mini App URL is required for real Telegram users. The local browser opens Telegram's share page instead.
- For deployment, set `VITE_HUB_URL` in each game and `VITE_TAP_URL`, `VITE_DODGE_URL`, `VITE_MEMORY_URL` in the Hub; set `VITE_API_URL` in all four frontends to the backend domain, with or without a trailing `/api`. Defaults are the local development ports. Set the public `PUBLIC_HUB_URL` in the server for Telegram's menu button.
- Production builds fall back to `https://tg-arcade-production.up.railway.app` when `VITE_API_URL` is not set; an explicit value overrides it.

## Railway backend

- Create a separate backend service in Railway from this repository and set its **Root Directory** to `server`.
- In the backend service Variables, set `DATABASE_URL` to the PostgreSQL service reference `${{Postgres.DATABASE_URL}}` (replace `Postgres` if the database service has another name). Railway supplies the internal URL automatically; do not paste a password into source control.
- Set `NODE_ENV=production`, `BOT_USERNAME`, `TELEGRAM_MINI_APP`, `PUBLIC_HUB_URL`, `CORS_ORIGINS` (comma-separated HTTPS frontend origins), and `BOT_TOKEN` in the backend service. Do not set `PORT` manually; Railway provides it.
- The backend also allows HTTPS `tg-arcade-*.vercel.app` preview domains. Set `CORS_ORIGINS` for any custom or differently named frontend domains.
- The Docker startup applies the Prisma schema before starting NestJS. Generate a public backend domain and check `/api/health`.
- `DATABASE_POOL_SIZE` defaults to 10 connections per backend replica (an explicit `connection_limit` in `DATABASE_URL` takes precedence). `API_RATE_LIMIT` defaults to 5 requests/second per Telegram user; `PUBLIC_RATE_LIMIT` defaults to 30/second per IP. These limits are per replica; a shared limiter is needed for multi-replica global limits.
- Keep database credentials private. If a password has been shared in a chat, rotate it in Railway and update the reference or any dependent services.
- Railway automatically enables Telegram webhooks when `RAILWAY_PUBLIC_DOMAIN` is available. The endpoint is `/api/telegram/webhook`; no polling process should run with the same token. Local polling is disabled by default; set `TELEGRAM_MODE=polling` only if deliberately running a single local instance. Set `PUBLIC_HUB_URL` to the deployed Hub HTTPS URL; without it, the bot opens the configured Mini App through its Telegram deep link.

## AdsGram 10x rewards

- The public Reward Block ID is `69036`. Both active games show the reward after a positive-score round; the base score remains if the user skips or the ad is unavailable.
- Set `ADSGRAM_REWARD_SECRET` in the backend and configure AdsGram's **Reward URL** as `https://YOUR-BACKEND/api/ads/confirm?userId=[userId]&secret=YOUR_SECRET`. Use the same secret in both places. The backend consumes a received confirmation once per completed round.
- Production requires `ADSGRAM_REWARD_SECRET` and a matching AdsGram Reward URL to grant 10x bonuses; SDK completion without a matching server receipt does not grant a reward. The reward is still 10x, not a fixed +100; a round can claim once, and there is no daily reward cap.
- The frontend can override the public ID with `VITE_ADSGRAM_BLOCK_ID`. Vite development mode uses AdsGram debug ads; production builds do not. `VITE_ADSGRAM_DEBUG=true` can explicitly enable test ads.
