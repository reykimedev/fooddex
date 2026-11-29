"""Address search for store branches, via Nominatim (OpenStreetMap, open data, ODbL).

On by default, switch FOODDEX_GEOCODE_ENABLED off to keep addresses at home. Read-only and failing
quietly (handbook decision 0021): no network means no results, and the location can still be set in
the shop. Only what is typed into the search goes out, limited to Switzerland, a few results at a time.
"""

import logging

import httpx

log = logging.getLogger(__name__)
USER_AGENT = "Fooddex/0.1 (self-hosted household inventory)"


def search(base_url: str, query: str, client: httpx.Client | None = None, limit: int = 5) -> list[dict]:
    try:
        c = client or httpx.Client(timeout=5, headers={"User-Agent": USER_AGENT})
        r = c.get(
            f"{base_url}/search",
            params={"q": query, "format": "jsonv2", "countrycodes": "ch", "limit": limit, "addressdetails": 0},
        )
        r.raise_for_status()
        rows = r.json()
    except (httpx.HTTPError, ValueError) as e:
        log.warning("address search failed", extra={"error": str(e)})
        return []
    out = []
    for row in rows if isinstance(rows, list) else []:
        try:
            out.append(
                {"label": str(row["display_name"])[:200], "latitude": float(row["lat"]), "longitude": float(row["lon"])}
            )
        except (KeyError, TypeError, ValueError):
            continue
    return out
