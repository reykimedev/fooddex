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
- Every text the user sees is in German and English in `packages/core/src/i18n/<area>.ts` (one file per area).
- Open Food Facts, Bring and store offers are outside services: read-only, off by switch, failing quietly (decision 0021).
- Sample data only in code and screenshots: no real names, addresses or receipts.

## Working in parallel without conflicts

Several people and agents work on Fooddex at once. These rules keep their pull requests from touching
the same lines:

- **Branch from current `main`, target `main`.** Don't stack a PR on another open PR. If you need
  unmerged work, wait for it or ask for it to be merged first. Merge `main` into a long-running branch
  rather than rebasing it.
- **One area per PR.** Keep a PR inside one area of the table below. A change that another area needs
  goes in its own small PR first, or to whoever owns that area.
- **Add, don't edit, the shared files.** New texts go in the area's i18n file. A new screen is one
  line in `nav.tsx` (route) and one in `App.tsx` (screen). Changelog entries are one fragment file each.
- **Migrations:** check `backend/migrations/versions/` on `main` just before you push. Take the next
  free number and set `down_revision` to the current head.
- **Small PRs, merged soon.** A branch that lives for days collects conflicts.

| Area | Owns |
| --- | --- |
| Home, Homie, search | `mobile/src/HomeScreen.tsx`, `HomieScreen.tsx`, `i18n/home.ts` |
| Places, boxes, items, checks | `mobile/src/PlaceScreen.tsx`, `ItemScreen.tsx`, `i18n/places.ts`, `backend/fooddex/api/inventory.py` |
| Scanner | `mobile/src/ScanScreen.tsx`, `i18n/scan.ts` |
| Lists | `mobile/src/ListScreen.tsx`, `i18n/list.ts`, `backend/fooddex/api/lists.py` |
| Stores | `mobile/src/StoresScreens.tsx`, `i18n/stores.ts`, `backend/fooddex/api/stores.py` |
| Account, sign-in, server | `mobile/src/LoginScreen.tsx`, `api.ts`, `storage.ts`, `i18n/account.ts`, `backend/fooddex/auth.py` |
| Offline sync | `mobile/src/SyncBar.tsx`, `syncStorage*.ts`, `packages/core/src/sync/`, `i18n/sync.ts`, `backend/fooddex/api/sync.py` |
| App shell | `mobile/App.tsx`, `nav.tsx`, `ui.tsx`, `i18n/common.ts`, `packages/core/src/tokens.ts` |

Shared ground (`packages/core/src/api.ts`, `types.ts`, `backend/fooddex/models.py`): add new members
at the end of the right section, and don't reorder or reformat existing ones.
