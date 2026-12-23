FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-package-lock --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-package-lock --no-fund

FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/*.ts ./src/
COPY --from=build /app/src/server ./src/server
ENV PRACTICE_ROOM_BUNDLED_STARTERS=/app/bundled-starter-projects
COPY data/question-bank/starter-projects ./bundled-starter-projects
EXPOSE 4174
CMD ["node", "src/server/index.ts"]
