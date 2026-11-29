# Web app and API in one image: the backend serves the built frontend.
FROM node:22-alpine AS web
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY frontend/package.json frontend/
COPY mobile/package.json mobile/
RUN npm ci --workspace @fooddex/web --include-workspace-root=false --ignore-scripts
COPY packages/core packages/core
COPY frontend frontend
RUN npm --workspace @fooddex/web run build

FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/app/.venv PATH="/app/.venv/bin:$PATH" \
    FOODDEX_DATABASE_URL=sqlite:////data/fooddex.db FOODDEX_STATIC_DIR=/app/web
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
RUN uv sync --frozen --no-dev
COPY --from=web /src/frontend/dist /app/web
RUN useradd --system --uid 10001 fooddex && mkdir /data && chown fooddex /data
USER fooddex
VOLUME /data
EXPOSE 8000
HEALTHCHECK CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')"
CMD ["sh", "-c", "python -m fooddex migrate && exec gunicorn -b 0.0.0.0:8000 -w 1 --threads 8 'fooddex:create_app()'"]
