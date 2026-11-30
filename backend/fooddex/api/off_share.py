"""Share a hand-made product with Open Food Facts (opt-in, see fooddex.off_share).

GET shows exactly what would be sent; POST sends it, but only with `confirm: true` and the same fields
the member saw (a product edited in between is refused, so nobody sends what they didn't see).
"""

from flask import g, jsonify
from pydantic import BaseModel
from sqlalchemy import select

from fooddex import off_share
from fooddex.api import api, body, db, settings
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import OffShare, Product


class ShareIn(BaseModel):
    confirm: bool = False
    # The fields the member saw in the preview; must still match the product.
    fields: dict = {}
    lang: str = "de"


def _ready() -> bool:
    cfg = settings()
    return cfg.off_share_dry_run or bool(cfg.off_share_user and cfg.off_share_password)


def _preview(p: Product, done: OffShare | None) -> dict:
    cfg = settings()
    photo = off_share.photo_file(p, cfg.photo_dir)
    return {
        "enabled": cfg.off_share_enabled,
        # Switched on, but no Open Food Facts account set on the server yet.
        "ready": cfg.off_share_enabled and _ready(),
        "dry_run": cfg.off_share_dry_run,
        "blocked": off_share.blocked(p),
        "fields": off_share.fields(p),
        "photo_url": p.image_url if photo else None,
        "shared_at": done.shared_at.isoformat() if done else None,
        "photo_sent": bool(done and done.photo_sent),
    }


def _done(s, pid: int) -> OffShare | None:
    return s.scalar(select(OffShare).where(OffShare.product_id == pid))


@api.get("/products/<int:pid>/off-share")
def off_share_preview(pid: int):
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        return jsonify(_preview(p, _done(s, pid)))


@api.post("/products/<int:pid>/off-share")
def off_share_send(pid: int):
    data = body(ShareIn)
    cfg = settings()
    if not cfg.off_share_enabled:
        raise ApiError(409, "off_share_off", "Sharing with Open Food Facts is switched off on this server")
    if not _ready():
        raise ApiError(409, "off_share_not_set_up", "No Open Food Facts account is set on this server")
    if not data.confirm:
        raise ApiError(422, "not_confirmed", "Confirm first: nothing is sent without it")
    lang = data.lang if data.lang in off_share.LANGS else "de"
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        if _done(s, pid):
            raise ApiError(409, "already_shared", "This product was shared already")
        if why := off_share.blocked(p):
            raise ApiError(409, why, "Only products made by hand with a barcode can be shared")
        sent = off_share.fields(p)
        if data.fields != sent:
            raise ApiError(409, "changed", "The product changed since you looked; check what is sent again")
        photo = off_share.photo_file(p, cfg.photo_dir)
        if cfg.off_share_dry_run:
            # Test mode: show what would go out, send nothing, remember nothing.
            return jsonify(dry_run=True, sent={**sent, "lang": lang}, photo=bool(photo), preview=_preview(p, None))
        try:
            photo_sent = off_share.send(
                cfg.off_share_base_url, cfg.off_share_user, cfg.off_share_password, sent, lang, photo
            )
        except off_share.ShareError as e:
            raise ApiError(502 if e.code == "off_unreachable" else 409, e.code, e.message) from e
        done = OffShare(product_id=p.id, user_id=g.user["id"], sent={**sent, "lang": lang}, photo_sent=photo_sent)
        s.add(done)
        s.flush()
        return jsonify(dry_run=False, sent=done.sent, photo=photo_sent, preview=_preview(p, done))
