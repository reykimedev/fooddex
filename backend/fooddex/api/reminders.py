"""Reminders (#47): the member's open reminders, what a phone should show now, and the switches."""

import re
from datetime import UTC, datetime
from typing import Literal
from zoneinfo import ZoneInfo

from flask import g, jsonify
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import update

from fooddex import reminders
from fooddex.api import api, body, db, settings
from fooddex.api.inventory import _raise
from fooddex.errors import not_found
from fooddex.models import Reminder

HM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _tz() -> ZoneInfo:
    return ZoneInfo(settings().timezone)


class ReminderSettingsIn(BaseModel):
    kinds: list[Literal["out", "low", "expiring", "expired", "check"]] | None = None
    expiring_days: int | None = Field(default=None, ge=0, le=30)
    quiet_from: str | None = None
    quiet_until: str | None = None
    digest_at: str | None = None

    @field_validator("quiet_from", "quiet_until", "digest_at")
    @classmethod
    def _time(cls, v: str | None) -> str | None:
        if v is not None and not HM.match(v):
            raise ValueError("a time like 07:30")
        return v


@api.get("/reminders")
def list_reminders():
    """Open reminders, most pressing first, made fresh for this call."""
    me = g.user["id"]
    with db().session() as s:
        reminders.refresh(s, me, datetime.now(UTC), _tz())
        return jsonify(
            reminders=[reminders.serialize(r) for r in reminders.open_reminders(s, me)],
            settings=reminders.serialize_settings(reminders.settings_of(s, me)),
        )


@api.post("/reminders/notify")
def notify_reminders():
    """For the phone: what to show as notifications now. What it gets counts as shown."""
    with db().session() as s:
        return jsonify(reminders.notify(s, g.user["id"], datetime.now(UTC), _tz()))


@api.post("/reminders/<int:rid>/dismiss")
def dismiss_reminder(rid: int):
    """Put one away; it stays away while its reason lasts."""
    with db().session() as s:
        r = s.get(Reminder, rid)
        if r is None or r.user_id != g.user["id"]:
            _raise(not_found("Reminder"))
        assert r is not None
        r.dismissed_at = r.dismissed_at or datetime.now(UTC)
    return "", 204


@api.post("/reminders/dismiss")
def dismiss_all_reminders():
    with db().session() as s:
        s.execute(
            update(Reminder)
            .where(Reminder.user_id == g.user["id"], Reminder.dismissed_at.is_(None))
            .values(dismissed_at=datetime.now(UTC))
        )
    return "", 204


@api.get("/reminders/settings")
def get_reminder_settings():
    with db().session() as s:
        return jsonify(reminders.serialize_settings(reminders.settings_of(s, g.user["id"])))


@api.put("/reminders/settings")
def put_reminder_settings():
    """Change the switches; fields left out stay. Quiet hours and the digest time take null to turn off."""
    data = body(ReminderSettingsIn)
    sent = data.model_fields_set
    with db().session() as s:
        cfg = reminders.settings_of(s, g.user["id"])
        if data.kinds is not None:
            cfg.kinds = [k for k in reminders.KINDS if k in data.kinds]
        if data.expiring_days is not None:
            cfg.expiring_days = data.expiring_days
        for f in ("quiet_from", "quiet_until", "digest_at"):
            if f in sent:
                setattr(cfg, f, getattr(data, f))
        if "digest_at" in sent:
            # The first summary comes at the next digest time, not at once.
            cfg.last_digest_at = datetime.now(UTC)
        reminders.refresh(s, g.user["id"], datetime.now(UTC), _tz())
        return jsonify(reminders.serialize_settings(cfg))
