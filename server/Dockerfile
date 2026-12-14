FROM --platform=$BUILDPLATFORM oven/bun:1.4-alpine AS web
WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN bunx tsc -b && bunx vite build --outDir /out --emptyOutDir

FROM oven/bun:1.4-alpine
RUN apk add --no-cache su-exec
WORKDIR /app
COPY server/package.json server/bun.lock ./
RUN bun install --production --frozen-lockfile && rm -rf /root/.bun
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/migrations ./migrations
COPY server/docker-entrypoint.sh /usr/local/bin/
COPY --from=web /out ./public
ENV ENVSLOT_DATA_DIR=/data PORT=8080 NODE_ENV=production
RUN mkdir -p /data && chown bun:bun /data
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/api/v1/health >/dev/null || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "src/bun.ts"]
