"""Product photos taken in the app, for products Open Food Facts has no picture of.

Stored as files in `photo_dir` (on the data volume in the image), named by a random token. The photo
links are public like Open Food Facts image links, so a phone's image view can load them without a
session; the random name (128 bits) is what keeps them private to whoever has the link.
"""

import contextlib
import os
import secrets

from flask import jsonify, request, send_from_directory

from fooddex import serialize
from fooddex.api import api, db, settings
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import Product

MAX_BYTES = 6 * 1024 * 1024
# Magic bytes of the formats a phone camera or browser sends.
KINDS = {b"\xff\xd8\xff": "jpg", b"\x89PNG\r\n\x1a\n": "png"}
PREFIX = "/api/photos/"


def _kind(data: bytes) -> str | None:
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return next((ext for magic, ext in KINDS.items() if data.startswith(magic)), None)


@api.post("/products/<int:pid>/photo")
def upload_photo(pid: int):
    """A photo for the product (multipart field `photo`): replaces the product's picture."""
    f = request.files.get("photo")
    if f is None:
        raise ApiError(422, "invalid", "Send the picture as the form field 'photo'")
    data = f.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ApiError(413, "too_large", "The picture is larger than 6 MB")
    ext = _kind(data)
    if ext is None:
        raise ApiError(415, "unsupported", "Only JPEG, PNG or WebP pictures")
    folder = settings().photo_dir
    os.makedirs(folder, exist_ok=True)
    name = f"{secrets.token_hex(16)}.{ext}"
    with open(os.path.join(folder, name), "wb") as out:
        out.write(data)
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        old = p.image_url
        p.image_url = request.host_url.rstrip("/") + PREFIX + name
        s.flush()
        s.refresh(p)
        result = serialize.product(p)
    # The photo it replaces was ours: remove the file.
    if old and PREFIX in old:
        old_name = os.path.basename(old)
        if old_name != name:
            with contextlib.suppress(OSError):
                os.remove(os.path.join(folder, old_name))
    return jsonify(result)


@api.get("/photos/<name>")
def photo(name: str):
    if not (len(name) <= 40 and name.replace(".", "").isalnum()):
        raise not_found("Photo")
    return send_from_directory(os.path.abspath(settings().photo_dir), name, max_age=31536000)
