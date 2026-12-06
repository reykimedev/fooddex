# The app (the same one that runs on Android, built for the browser) and the API in one image.
FROM node:22-alpine AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY mobile/package.json mobile/
RUN npm ci --workspace @fooddex/mobile --include-workspace-root=false --ignore-scripts
COPY packages/core packages/core
COPY mobile mobile
RUN npm --workspace @fooddex/mobile run build:web

FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv PATH="/app/.venv/bin:$PATH" \
    FOODDEX_DATABASE_URL=sqlite:////data/fooddex.db FOODDEX_STATIC_DIR=/app/web FOODDEX_PHOTO_DIR=/data/photos \
    FOODDEX_SECRET_KEY_FILE=/data/secret.key
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
RUN uv sync --frozen --no-dev
COPY --from=web /src/mobile/dist /app/web
RUN useradd --system --uid 10001 fooddex && mkdir /data && chown fooddex /data
USER fooddex
VOLUME /data
EXPOSE 8000
HEALTHCHECK CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')"
CMD ["sh", "-c", "python -m fooddex migrate && exec gunicorn -b 0.0.0.0:8000 -w 1 --threads 32 'fooddex:create_app()'"]
