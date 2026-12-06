"""Share a hand-made product with Open Food Facts (opt-in, see fooddex.off_share).

GET shows exactly what would be sent; POST sends it, but only with `confirm: true` and the same fields
the member saw (a product edited in between is refused, so nobody sends what they didn't see).

Shares go out under the sending member's own Open Food Facts account, which they connect in Settings
(/off-share/account). The password is sealed with the server key (fooddex.vault) and never sent back.
"""

from flask import g, jsonify
from pydantic import BaseModel, Field
from sqlalchemy import select

from fooddex import off_share, vault
from fooddex.api import api, body, db, settings
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import OffAccount, OffShare, Product, now


class ShareIn(BaseModel):
    confirm: bool = False
    # The fields the member saw in the preview; must still match the product.
    fields: dict = {}
    lang: str = "de"


class AccountIn(BaseModel):
    # The Open Food Facts user name (not the e-mail address: their API only takes the name).
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=200)


def _account(s) -> OffAccount | None:
    """The signed-in member's own Open Food Facts account."""
    return s.scalar(select(OffAccount).where(OffAccount.user_id == g.user["id"]))


def _account_out(a: OffAccount | None) -> dict:
    # Never the password, sealed or not.
    return {
        "enabled": settings().off_share_enabled,
        "connected": a is not None,
        "username": a.username if a else None,
        "connected_at": a.connected_at.isoformat() if a else None,
    }


def _preview(p: Product, done: OffShare | None, account: OffAccount | None) -> dict:
    cfg = settings()
    photo = off_share.photo_file(p, cfg.photo_dir)
    return {
        "enabled": cfg.off_share_enabled,
        # This member connected their own Open Food Facts account (or the server is in test mode).
        "account": account is not None,
        "ready": cfg.off_share_enabled and (cfg.off_share_dry_run or account is not None),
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
        return jsonify(_preview(p, _done(s, pid), _account(s)))


@api.get("/off-share/account")
def off_account_get():
    with db().session() as s:
        return jsonify(_account_out(_account(s)))


@api.put("/off-share/account")
def off_account_connect():
    """Connect (or replace) the signed-in member's Open Food Facts login. Nothing is sent to Open Food Facts."""
    data = body(AccountIn)
    cfg = settings()
    if not cfg.off_share_enabled:
        raise ApiError(409, "off_share_off", "Sharing with Open Food Facts is switched off on this server")
    username = data.username.strip()
    if not username or "@" in username:
        raise ApiError(422, "off_username", "Use your Open Food Facts user name, not your e-mail address")
    with db().session() as s:
        a = _account(s) or OffAccount(user_id=g.user["id"])
        a.username = username
        a.password_sealed = vault.seal(cfg, data.password)
        a.connected_at = now()
        s.add(a)
        s.flush()
        return jsonify(_account_out(a))


@api.delete("/off-share/account")
def off_account_disconnect():
    with db().session() as s:
        if a := _account(s):
            s.delete(a)
        return jsonify(_account_out(None))


@api.post("/products/<int:pid>/off-share")
def off_share_send(pid: int):
    data = body(ShareIn)
    cfg = settings()
    if not cfg.off_share_enabled:
        raise ApiError(409, "off_share_off", "Sharing with Open Food Facts is switched off on this server")
    if not data.confirm:
        raise ApiError(422, "not_confirmed", "Confirm first: nothing is sent without it")
    lang = data.lang if data.lang in off_share.LANGS else "de"
    with db().session() as s:
        p = s.get(Product, pid) or _raise(not_found("Product"))
        account = _account(s)
        if not cfg.off_share_dry_run and account is None:
            raise ApiError(409, "off_share_not_set_up", "Connect your Open Food Facts account in Settings first")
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
            return jsonify(
                dry_run=True, sent={**sent, "lang": lang}, photo=bool(photo), preview=_preview(p, None, account)
            )
        try:
            password = vault.unseal(cfg, account.password_sealed)
        except vault.Unreadable as e:
            raise ApiError(
                409, "off_account_unreadable", "Connect your Open Food Facts account in Settings again"
            ) from e
        try:
            photo_sent = off_share.send(cfg.off_share_base_url, account.username, password, sent, lang, photo)
        except off_share.ShareError as e:
            raise ApiError(502 if e.code == "off_unreachable" else 409, e.code, e.message) from e
        done = OffShare(product_id=p.id, user_id=g.user["id"], sent={**sent, "lang": lang}, photo_sent=photo_sent)
        s.add(done)
        s.flush()
        return jsonify(dry_run=False, sent=done.sent, photo=photo_sent, preview=_preview(p, done, account))
