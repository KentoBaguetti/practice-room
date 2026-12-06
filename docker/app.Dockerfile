FROM docker:29-cli@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25 AS docker_cli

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
COPY --from=docker_cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/*.ts ./src/
COPY --from=build /app/src/server ./src/server
ENV PRACTICE_ROOM_BUNDLED_STARTERS=/app/bundled-starter-projects
COPY data/question-bank/starter-projects ./bundled-starter-projects
EXPOSE 4174
CMD ["node", "src/server/index.ts"]
