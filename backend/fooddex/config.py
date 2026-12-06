from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Read from FOODDEX_* environment variables."""

    model_config = SettingsConfigDict(env_prefix="FOODDEX_")

    database_url: str = "sqlite:///fooddex.db"
    # Barcode lookups go to Open Food Facts unless switched off (offline households, tests).
    off_enabled: bool = True
    off_base_url: str = "https://world.openfoodfacts.org"
    # The Swiss Open Food Facts products shipped with Fooddex answer scans first, without the network.
    off_builtin: bool = True
    # Sharing a hand-made product back to Open Food Facts: off unless switched on, and only when a member
    # taps Share and confirms. Each member connects their own Open Food Facts account in Settings and posts
    # go under it. Dry run sends nothing and needs no account.
    off_share_enabled: bool = False
    off_share_base_url: str = "https://world.openfoodfacts.org"
    off_share_dry_run: bool = False
    # Key that seals members' Open Food Facts passwords in the database (fooddex.vault). Without
    # FOODDEX_SECRET_KEY the server makes one in this file on first use; keep it out of database backups.
    secret_key: str | None = None
    secret_key_file: str = "secret.key"
    # Products the household keeps on hand are flagged "use soon" this many days before expiry.
    use_soon_days: int = 3
    # Scheduled jobs (backups, reminders, clean-up) run in a background thread of the server (fooddex.jobs).
    # Switch off when something else runs `python -m fooddex jobs` instead, e.g. a cron job.
    jobs_enabled: bool = True
    # The household's time zone: daily jobs run at local times.
    timezone: str = "Europe/Zurich"
    static_dir: str | None = None
    # Product photos taken in the app (on the data volume in the image).
    photo_dir: str = "photos"
    # Sign-in. Sessions slide: each use within the window extends them.
    session_days: int = 30
    invite_days: int = 7
    # New households: "closed" (only the first owner at setup, then invite links) or "open" (anyone can sign up
    # and gets a household of their own, for a server that hosts several households).
    signup: Literal["closed", "open"] = "closed"
    # Set when Fooddex is served over HTTPS so the session cookie is never sent in clear text.
    secure_cookies: bool = False
    # Failed sign-ins allowed per address in 15 minutes.
    login_attempts: int = 5
    # Reverse proxies (Caddy, Traefik) in front of Fooddex: trust that many X-Forwarded-* hops.
    proxy_hops: int = 0
    # Price estimates from Open Prices (Open Food Facts) when the household has none of its own.
    open_prices_enabled: bool = True
    open_prices_base_url: str = "https://prices.openfoodfacts.org"
    # Add the built-in Swiss chains (Migros, Coop, Denner, ...) to a household that never had them.
    builtin_stores: bool = True
    # Address search for store branches (OpenStreetMap Nominatim). On unless switched off.
    geocode_enabled: bool = True
    geocode_base_url: str = "https://nominatim.openstreetmap.org"
