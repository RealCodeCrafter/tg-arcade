FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["sh", "-c", "npx prisma db execute --schema prisma/schema.prisma --file prisma/game-name.sql && npx prisma db push --skip-generate && node dist/main.js"]
