FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app

RUN corepack enable
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/deviceos-api/package.json apps/deviceos-api/package.json
COPY packages/api-contracts/package.json packages/api-contracts/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
RUN corepack prepare "$(node -p 'require("./package.json").packageManager')" --activate
RUN pnpm install --frozen-lockfile --prod=false

COPY apps/api/prisma apps/api/prisma
COPY apps/deviceos-api apps/deviceos-api
COPY packages packages
RUN pnpm --filter @ooro/deviceos-api build

FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS runtime

ENV NODE_ENV=production
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 libssl3 android-sdk-build-tools && rm -rf /var/lib/apt/lists/*
COPY --from=build /app ./

RUN mkdir -p /var/lib/ooro/deviceos-releases /var/lib/ooro/private-documents \
    && chown -R node:node /var/lib/ooro
USER node
EXPOSE 8081
WORKDIR /app/apps/deviceos-api
CMD ["node", "dist/standalone.js"]
