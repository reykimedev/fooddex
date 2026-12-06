"""Share a hand-made product with Open Food Facts: opt-in, one product at a time, after the member saw what goes out.

The only write to an outside service (repo rule on decision 0021): nothing is sent unless the server
switch is on and a member taps Share and confirms. What is sent is exactly `fields()` plus the front
photo the household took, nothing else (no stock, prices, places, ratings or who we are).

Uses the Open Food Facts write API (cgi/product_jqm2.pl for the fields, cgi/product_image_upload.pl
for the photo) with the sending member's own Open Food Facts account. A product Open Food Facts already
has is never overwritten.
"""

import logging
import os

import httpx

from fooddex.models import Product
from fooddex.off import USER_AGENT

log = logging.getLogger(__name__)
PHOTO_PREFIX = "/api/photos/"
LANGS = ("de", "en", "fr", "it")


class ShareError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def quantity(p: Product) -> str | None:
    """Package size as Open Food Facts writes it: "500 g", "1 l", "6 pcs"."""
    if not p.package_amount:
        return None
    amount = f"{p.package_amount:g}"
    return f"{amount} {p.package_unit}".strip() if p.package_unit else amount


def fields(p: Product) -> dict:
    """What would be sent, as the member sees it before confirming. Empty values are not sent."""
    return {"barcode": p.barcode, "name": p.name, "brand": p.brand, "quantity": quantity(p)}


def photo_file(p: Product, photo_dir: str) -> str | None:
    """The front photo the household took for this product (never someone else's picture)."""
    url = p.image_url or ""
    if PHOTO_PREFIX not in url:
        return None
    path = os.path.join(photo_dir, os.path.basename(url))
    return path if os.path.isfile(path) else None


def blocked(p: Product) -> str | None:
    """Why this product can't be shared, or None."""
    if not p.barcode:
        return "no_barcode"
    if p.source == "off" or p.off_data:
        return "from_off"
    return None


def send(
    base_url: str,
    user: str,
    password: str,
    sent: dict,
    lang: str,
    photo: str | None,
    client: httpx.Client | None = None,
) -> bool:
    """Send the fields, then the photo. True when the photo went too. Raises ShareError."""
    c = client or httpx.Client(timeout=20, headers={"User-Agent": USER_AGENT})
    code = sent["barcode"]
    try:
        r = c.get(f"{base_url}/api/v2/product/{code}.json", params={"fields": "code"})
        if r.status_code == 200 and r.json().get("status") == 1:
            raise ShareError("already_on_off", "Open Food Facts already has this product")
        form = {"code": code, "user_id": user, "password": password, "lang": lang, "product_name": sent["name"]}
        if sent.get("brand"):
            form["brands"] = sent["brand"]
        if sent.get("quantity"):
            form["quantity"] = sent["quantity"]
        r = c.post(f"{base_url}/cgi/product_jqm2.pl", data=form)
        r.raise_for_status()
        if r.json().get("status") != 1:
            raise ShareError(
                "off_refused", "Open Food Facts did not take the product. Check your Open Food Facts login in Settings."
            )
    except (httpx.HTTPError, ValueError) as e:
        log.warning("open food facts share failed", extra={"barcode": code, "error": str(e)})
        raise ShareError("off_unreachable", "Open Food Facts could not be reached") from e
    if not photo:
        return False
    field = f"front_{lang}"
    try:
        with open(photo, "rb") as f:
            r = c.post(
                f"{base_url}/cgi/product_image_upload.pl",
                data={"code": code, "user_id": user, "password": password, "imagefield": field},
                files={f"imgupload_{field}": (os.path.basename(photo), f.read())},
            )
        r.raise_for_status()
        return str(r.json().get("status", "")).startswith("status ok")
    except (OSError, httpx.HTTPError, ValueError) as e:
        # The product is on Open Food Facts already; the photo can be added there later.
        log.warning("open food facts photo upload failed", extra={"barcode": code, "error": str(e)})
        return False
