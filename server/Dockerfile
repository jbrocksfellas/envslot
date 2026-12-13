FROM oven/bun:1.4-alpine AS web
WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN bunx tsc -b && bunx vite build --outDir /out --emptyOutDir

FROM oven/bun:1.4-alpine
WORKDIR /app
COPY server/package.json server/bun.lock ./
RUN bun install --production --frozen-lockfile
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/migrations ./migrations
COPY --from=web /out ./public
ENV ENVSLOT_DATA_DIR=/data PORT=8080 NODE_ENV=production
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/v1/health >/dev/null || exit 1
CMD ["bun", "src/bun.ts"]
