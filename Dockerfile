# Gesamtes Image: PWA (apps/web) bauen und zusammen mit der API (apps/api) ausliefern.
# Build-Kontext ist das Repo-Root.

FROM node:22-alpine AS web
WORKDIR /web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build

FROM python:3.13-slim
RUN pip install --no-cache-dir uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY apps/api/pyproject.toml apps/api/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY apps/api/src ./src
COPY apps/api/alembic.ini apps/api/entrypoint.sh ./
COPY apps/api/migrations ./migrations
RUN uv sync --frozen --no-dev && chmod +x entrypoint.sh
COPY --from=web /web/dist ./web
ENV PATH="/app/.venv/bin:$PATH" WEB_DIR=/app/web
EXPOSE 8000
CMD ["./entrypoint.sh"]
