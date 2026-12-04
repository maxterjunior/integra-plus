# INTEGRA 360 · imagen única: la API (Bun + Elysia) sirve la web compilada y la API bajo /api.
# Al arrancar instala/actualiza las funciones SQL de postgres/ (reejecutable) y luego levanta el servidor.

FROM oven/bun:1.4.4 AS web
WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web ./
RUN bun run build

FROM oven/bun:1.4.4 AS api
WORKDIR /app/api
COPY api/package.json api/bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4.4-slim AS runtime
WORKDIR /app/api
ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/web/dist

COPY --from=api --chown=bun:bun /app/api/node_modules ./node_modules
COPY --chown=bun:bun api/package.json api/tsconfig.json ./
COPY --chown=bun:bun api/src ./src
COPY --chown=bun:bun api/scripts ./scripts
COPY --chown=bun:bun postgres /app/postgres
COPY --from=web --chown=bun:bun /app/web/dist /app/web/dist

USER bun
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:3000/api/salud'); if (!r.ok) process.exit(1)"

CMD ["sh", "-c", "bun scripts/instalar-funciones.ts && exec bun src/index.ts"]
