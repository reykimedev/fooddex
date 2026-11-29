# Fooddex

What is where at home, how much is left, and what to buy. A food inventory and shopping-list app
for one household: web app plus Android app, self-hosted.

- **Inventory:** places (fridge, freezer, pantry, cellar) and labelled boxes, quantities, optional best-before dates.
- **Barcodes:** scan to add; unknown products are looked up on [Open Food Facts](https://world.openfoodfacts.org).
- **Prices:** a usual price per store from your own prices, always an estimate.
  Where you have none, prices from
  [Open Prices](https://prices.openfoodfacts.org) (Open Food Facts, ODbL) fill in.
- **Use it up:** taking the last one puts it on the shopping list; products with a minimum stock restock themselves.
- **Shopping lists:** several lists (Groceries, Hardware, IKEA), each store branch sorted in its own aisle order, notes per item.

The mockups and the plan are linked from the project; this repo is the app.

## Layout

| Folder | What |
| --- | --- |
| `backend/` | Flask API, SQLAlchemy and Alembic, SQLite by default |
| `mobile/` | The app: Expo (React Native) for Android, and for the browser with react-native-web |
| `packages/core/` | Shared TypeScript: types, API client, colours, icons, German and English texts |
| `brand/` | Icon and brand notes |

## Run it

```sh
docker compose up -d          # http://localhost:8000
```

## Develop

```sh
cd backend && uv sync && uv run python -m fooddex migrate && uv run python -m fooddex seed
uv run flask --app 'fooddex:create_app()' run          # API on :5000
npm install && cd mobile && EXPO_PUBLIC_FOODDEX_URL=http://<your-pc>:5000 npx expo start
# In a browser: build with `npm run build:web` and run the API with FOODDEX_STATIC_DIR=mobile/dist
```

Checks (what CI runs): `uv run ruff check . && uv run pytest` in `backend/`, and
`npm run typecheck && npm run lint && npm --workspace @fooddex/core test` at the root.

Follows the [BitsAndBricks handbook](https://github.com/bitsandbricks-ch/handbook), profiles web-app and mobile.
