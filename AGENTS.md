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
- changelog: `scripts/check-changelog.sh origin/main "<PR title>"`

## Repo-specific rules

- Work from an issue: open one if there is none, comment when you start and when blocked, link it from the PR.
- Commits and PR titles follow Conventional Commits, with these scopes: `api`, `web`, `mobile`, `core`, `brand`, `ci`, `deps`.
- Schema changes go through an Alembic migration in `backend/migrations/versions/`; `test_migrations.py` fails when models and migrations differ.
- One server holds many households. A new table of household data mixes in `Owned` (or `Synced`) from `fooddex/models.py` and gets `household_id` in its migration; queries are scoped by `fooddex/db.py`, and `test_households.py` fails for a table without it.
- Colours, radii and fonts come from `packages/core/src/tokens.ts`; don't hard-code hex values in screens.
- Every text the user sees is in German and English in `packages/core/src/i18n/<area>.ts` (one file per area).
- Open Food Facts, Bring and store offers are outside services: read-only, off by switch, failing quietly (decision 0021).
  One exception: a member may share a product made by hand back to Open Food Facts. That share is opt-in
  (server switch off by default), shows exactly what is sent and its licences first, and sends nothing
  until the member confirms (`backend/fooddex/off_share.py`). It goes out under the member's own Open
  Food Facts account, whose password is sealed with the server key (`backend/fooddex/vault.py`) and never
  returned to an app. Tests use a mock, never the real service.
- Sample data only in code and screenshots: no real names, addresses or receipts.

## Working in parallel without conflicts

Several people and agents work on Fooddex at once. These rules keep their pull requests from touching
the same lines:

- **Branch from current `main`, target `main`.** Don't stack a PR on another open PR. If you need
  unmerged work, wait for it or ask for it to be merged first. Merge `main` into a long-running branch
  rather than rebasing it.
- **One area per PR.** Keep a PR inside one area of the table below. A change that another area needs
  goes in its own small PR first, or to whoever owns that area.
- **Add, don't edit, the shared files.** New texts go in the area's i18n file. A feature with a
  block of its own texts (a new sheet or screen) gets its own `i18n/<feature>.ts`, added with one
  import and one entry in `i18n.ts`. A new screen is one line in `nav.tsx` (route) and one in
  `App.tsx` (screen).
- **Changelog: one new fragment per PR, never a shared file.** Add
  `changelog.d/<short-name>.<added|changed|fixed|removed|deprecated|security>.md` (see
  `changelog.d/README.md`). CI fails a PR that changes app, core or server code without one, unless
  its title type is `chore`, `ci`, `docs`, `test`, `refactor`, `build`, `style` or `revert`.
- **Never append at the end of a file.** Two PRs that both add at the end of the same file always
  conflict, even when their lines have nothing to do with each other. Put new members next to the
  ones they belong with (a new text key under the related keys, a new field after the related
  field).
- **Migrations:** check `backend/migrations/versions/` on `main` just before you push. Take the next
  free number and set `down_revision` to the current head. If another PR took the same number
  first, merge `main` and renumber yours.
- **Small PRs, merged soon.** A branch that lives for days collects conflicts.
- **When a PR conflicts, merge `main` into it** (don't rebase or force-push), keep both sides, and
  run the checks again before pushing.

| Area | Owns |
| --- | --- |
| Home, Homie, search | `mobile/src/HomeScreen.tsx`, `HomieScreen.tsx`, `i18n/home.ts` |
| Places, boxes, items, checks | `mobile/src/PlaceScreen.tsx`, `ItemScreen.tsx`, `i18n/places.ts`, `i18n/items.ts`, `backend/fooddex/api/inventory.py` |
| Prices | `i18n/prices.ts`, `backend/fooddex/api/prices.py` |
| Scanner | `mobile/src/ScanScreen.tsx`, `i18n/scan.ts` |
| Lists | `mobile/src/ListScreen.tsx`, `i18n/list.ts`, `backend/fooddex/api/lists.py` |
| Stores | `mobile/src/StoresScreens.tsx`, `i18n/stores.ts`, `backend/fooddex/api/stores.py` |
| Account, sign-in, server | `mobile/src/LoginScreen.tsx`, `api.ts`, `storage.ts`, `i18n/account.ts`, `backend/fooddex/auth.py` |
| Offline sync | `mobile/src/SyncBar.tsx`, `syncStorage*.ts`, `packages/core/src/sync/`, `i18n/sync.ts`, `backend/fooddex/api/sync.py` |
| App shell | `mobile/App.tsx`, `nav.tsx`, `ui.tsx`, `i18n/common.ts`, `packages/core/src/tokens.ts` |

Shared ground (`packages/core/src/api.ts`, `types.ts`, `backend/fooddex/models.py`): add new members
inside the right section, next to the ones they belong with (never at the end of the file), and
don't reorder or reformat existing ones. A new schema with its own helpers goes in its own module,
`packages/core/src/<feature>.ts`, exported by one line in `index.ts`, instead of growing `types.ts`.
