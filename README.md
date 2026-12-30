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
- A verified referral earns 100 points once per invited user, only after that user finishes a game and earns at least 1 point.
- Games submit their score to the backend when the round ends; the Hub refreshes scores and the tournament automatically.
- Configure `BOT_USERNAME` and `TELEGRAM_MINI_APP` in `server/.env` for the Telegram referral link. Telegram sharing opens its native contact/chat picker; a public HTTPS Mini App URL is required for real Telegram users. The local browser opens Telegram's share page instead.
- For deployment, set `VITE_HUB_URL` in each game and `VITE_TAP_URL`, `VITE_DODGE_URL`, `VITE_MEMORY_URL` in the Hub; set `VITE_API_URL` in all four frontends. Defaults are the local development ports. Set the public `PUBLIC_HUB_URL` in the server for Telegram's menu button.
