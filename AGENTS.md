# Rules for coding agents

These rules are for AI coding agents (Claude Code, Codex, Copilot, opencode, ...) working on Fooddex.
`CLAUDE.md` imports this file.

This repo follows the [BitsAndBricks handbook](https://github.com/bitsandbricks-ch/handbook),
profiles **web-app** and **mobile** (see `.mason.toml`). Read its core chapters and the blocks these
profiles list. The rules below are only what is specific to this repo.

## What this is

A household food inventory and shopping-list app for one household (handbook decision 0018: private
until released). Flask API in `backend/`, the app in `mobile/` (Expo: Android, and the browser via
react-native-web), and `packages/core/` shared with it (types, API client, tokens, icons, texts; decision 0019).

## Before you push

`pre-commit run --all-files`, then:

- `backend/`: `uv run ruff check . && uv run ruff format --check . && uv run pytest -q`
- root: `npm --workspace @fooddex/core test && npm run typecheck && npm run lint && npm --workspace @fooddex/mobile run build:web`

## Repo-specific rules

- Work from an issue: open one if there is none, comment when you start and when blocked, link it from the PR.
- Commits and PR titles follow Conventional Commits, with these scopes: `api`, `web`, `mobile`, `core`, `brand`, `ci`, `deps`.
- Schema changes go through an Alembic migration in `backend/migrations/versions/`; `test_migrations.py` fails when models and migrations differ.
- Colours, radii and fonts come from `packages/core/src/tokens.ts`; don't hard-code hex values in screens.
- Every text the user sees is in `packages/core/src/i18n.ts` in German and English.
- Open Food Facts, Bring and store offers are outside services: read-only, off by switch, failing quietly (decision 0021).
- Sample data only in code and screenshots: no real names, addresses or receipts.
