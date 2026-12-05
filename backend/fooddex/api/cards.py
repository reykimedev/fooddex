"""Loyalty cards (#55): the member's own cards and the ones shared with the household.

Only who added a card changes or removes it, shared or not. The number never leaves the server except
to the household's own apps.
"""

import re
from typing import Literal

from flask import g, jsonify
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import or_, select

from fooddex.api import api, body, db
from fooddex.api.inventory import _raise
from fooddex.errors import ApiError, not_found
from fooddex.models import LoyaltyCard, StoreChain

Format = Literal["ean13", "code128", "qr"]
# What a till scanner can read back: printable ASCII for Code 128, digits for EAN-13.
_PRINTABLE = re.compile(r"^[\x20-\x7e]+$")


def _number(v: str | None) -> str | None:
    if v is None:
        return v
    v = v.strip()
    if not v or not _PRINTABLE.match(v):
        raise ValueError("letters, digits and signs only")
    return v


class CardIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    number: str = Field(min_length=1, max_length=80)
    format: Format = "code128"
    chain_id: int | None = None
    shared: bool = False

    _n = field_validator("number")(_number)


class CardPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    number: str | None = Field(default=None, min_length=1, max_length=80)
    format: Format | None = None
    chain_id: int | None = None
    shared: bool | None = None

    _n = field_validator("number")(_number)


def check_number(fmt: str, number: str) -> None:
    if fmt == "ean13" and not re.fullmatch(r"\d{13}", number):
        raise ApiError(422, "invalid", "An EAN-13 card number has 13 digits")


def _out(c: LoyaltyCard) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "number": c.number,
        "format": c.format,
        "chain_id": c.chain_id,
        "chain_name": c.chain.name if c.chain else None,
        "shared": c.shared,
        "mine": c.user_id == g.user["id"],
    }


def _mine(s, cid: int) -> LoyaltyCard:
    c = s.get(LoyaltyCard, cid)
    if c is None or (c.user_id != g.user["id"] and not c.shared):
        raise not_found("Card")
    if c.user_id != g.user["id"]:
        raise ApiError(403, "forbidden", "Only who added a card can change it")
    return c


@api.get("/cards")
def list_cards():
    with db().session() as s:
        q = select(LoyaltyCard).where(or_(LoyaltyCard.user_id == g.user["id"], LoyaltyCard.shared.is_(True)))
        return jsonify([_out(c) for c in s.scalars(q.order_by(LoyaltyCard.name, LoyaltyCard.id))])


@api.post("/cards")
def create_card():
    data = body(CardIn)
    check_number(data.format, data.number)
    with db().session() as s:
        if data.chain_id is not None:
            s.get(StoreChain, data.chain_id) or _raise(not_found("Chain"))
        c = LoyaltyCard(user_id=g.user["id"], **data.model_dump())
        s.add(c)
        s.flush()
        return jsonify(_out(c)), 201


@api.patch("/cards/<int:cid>")
def update_card(cid: int):
    data = body(CardPatch)
    with db().session() as s:
        c = _mine(s, cid)
        fields = data.model_dump(exclude_unset=True)
        if fields.get("chain_id") is not None:
            s.get(StoreChain, fields["chain_id"]) or _raise(not_found("Chain"))
        for k, v in fields.items():
            if v is not None or k == "chain_id":
                setattr(c, k, v)
        check_number(c.format, c.number)
        s.flush()
        return jsonify(_out(c))


@api.delete("/cards/<int:cid>")
def delete_card(cid: int):
    with db().session() as s:
        s.delete(_mine(s, cid))
        return "", 204
