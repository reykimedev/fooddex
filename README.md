# Fooddex

What is where at home, how much is left, and what to buy. A food inventory and shopping-list app
for one household: web app plus Android app, self-hosted.

- **Inventory:** places (fridge, freezer, pantry, cellar) and labelled boxes, quantities, optional best-before dates.
- **Barcodes:** scan to add. The Swiss products of [Open Food Facts](https://world.openfoodfacts.org) (ODbL) are
  built into the server image, so most scans work without the network; others are looked up online.
  When the server can't be reached, the Android app asks Open Food Facts itself for a new code
  (build with `EXPO_PUBLIC_FOODDEX_OFF=off` to switch that off).
- **Prices:** a usual price per store from your own prices, always an estimate.
  Where you have none, prices from
  [Open Prices](https://prices.openfoodfacts.org) (Open Food Facts, ODbL) fill in.
- **Use it up:** taking the last one puts it on the shopping list; products with a minimum stock restock themselves.
- **Shopping lists:** several lists (Groceries, Hardware, IKEA), each store branch sorted in its own aisle order, notes per item.

The mockups and the plan are linked from the project; this repo is the app.

## Layout

| Folder | What |
| --- | --- |
| `backend/` | Flask API, SQLAlchemy and Alembic, SQLite by default or Postgres |
| `mobile/` | The app: Expo (React Native) for Android, and for the browser with react-native-web |
| `packages/core/` | Shared TypeScript: types, API client, colours, icons, German and English texts |
| `brand/` | Icon and brand notes |

## Run it

```sh
docker compose up -d          # http://localhost:8000
```

The server runs its scheduled jobs (clean-up now; backups and reminders later) in a background thread,
at local times in `FOODDEX_TIMEZONE` (default `Europe/Zurich`). To run them from cron instead, set
`FOODDEX_JOBS_ENABLED=false` and call `python -m fooddex jobs` every few minutes.

### On Postgres

SQLite is enough for one household at home. A server for several households runs on Postgres 16 or later:
`docker compose -f compose.postgres.yaml up -d`, or point `FOODDEX_DATABASE_URL` at your own database
(`postgresql+psycopg://user:password@host:5432/fooddex`). The server creates its tables on start.
With `FOODDEX_SIGNUP=open` anyone can sign up and gets a household of their own; by default only the first
owner sets up, and everyone else joins by invite link.

## Develop

```sh
cd backend && uv sync && uv run python -m fooddex migrate && uv run python -m fooddex seed
uv run flask --app 'fooddex:create_app()' run          # API on :5000
npm install && cd mobile && EXPO_PUBLIC_FOODDEX_URL=http://<your-pc>:5000 npx expo start
# In a browser: build with `npm run build:web` and run the API with FOODDEX_STATIC_DIR=mobile/dist
```

The built-in Open Food Facts products (`backend/fooddex/off_ch.db`) are not in git. The `off-data`
workflow builds them monthly onto the `off-data` pre-release; `gh release download off-data -p off_ch.db.gz`
gets them for development, or build them yourself with `scripts/off_builtin.py`.

Checks (what CI runs): `uv run ruff check . && uv run pytest` in `backend/` (CI runs pytest a second time on
Postgres: set `FOODDEX_TEST_DATABASE_URL=postgresql+psycopg://...` to do the same; that database is wiped), and
`npm run typecheck && npm run lint && npm --workspace @fooddex/core test` at the root.

Follows the [BitsAndBricks handbook](https://github.com/bitsandbricks-ch/handbook), profiles web-app and mobile.
