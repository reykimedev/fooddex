from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Read from FOODDEX_* environment variables."""

    model_config = SettingsConfigDict(env_prefix="FOODDEX_")

    database_url: str = "sqlite:///fooddex.db"
    # Barcode lookups go to Open Food Facts unless switched off (offline households, tests).
    off_enabled: bool = True
    off_base_url: str = "https://world.openfoodfacts.org"
    # Products the household keeps on hand are flagged "use soon" this many days before expiry.
    use_soon_days: int = 3
    static_dir: str | None = None
