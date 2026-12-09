FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Full node_modules are kept on purpose: the same image runs migrations and one-off scripts (seed, webhook).
COPY --from=build /app ./
EXPOSE 3000
CMD ["npm", "run", "start"]
