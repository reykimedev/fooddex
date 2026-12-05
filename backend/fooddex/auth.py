"""Local accounts (handbook decision 0020): password sign-in, expiring sessions, invite links.

Browsers get an HttpOnly cookie; the Android app sends the same token as a Bearer header.
Writes with a cookie must carry the X-Fooddex header: a custom header can't be sent cross-site
without a CORS preflight, which this app never allows, so this blocks CSRF.
"""

import hashlib
import logging
import secrets
import time
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta

from flask import Flask, g, jsonify, request
from pydantic import Field
from sqlalchemy import func, select
from werkzeug.security import check_password_hash, generate_password_hash

from fooddex import households
from fooddex.api import api, body, db, settings
from fooddex.errors import ApiError
from fooddex.models import AuthSession, Household, Invite, User
from fooddex.schemas import In

COOKIE = "fooddex_session"
CSRF_HEADER = "X-Fooddex"
PUBLIC = {"api.auth_status", "api.setup", "api.signup", "api.login", "api.accept_invite", "api.photo"}
audit = logging.getLogger("fooddex.audit")


class SetupIn(In):
    username: str = Field(min_length=2, max_length=40, pattern=r"^[a-zA-Z0-9._-]+$")
    display_name: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=10, max_length=200)
    client: str = Field(default="web", pattern=r"^(web|app)$")


class LoginIn(In):
    username: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=200)
    client: str = Field(default="web", pattern=r"^(web|app)$")


class AcceptIn(SetupIn):
    token: str = Field(min_length=20, max_length=100)


class ProfileIn(In):
    display_name: str = Field(min_length=1, max_length=60)


class PasswordIn(In):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=10, max_length=200)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _user(u: User) -> dict:
    return {"id": u.id, "username": u.username, "display_name": u.display_name, "role": u.role}


# Failed sign-ins per address and account, kept in memory (one server process is the normal case).
_failures: dict[str, deque[float]] = defaultdict(deque)


def _limited(addr: str) -> bool:
    q = _failures[addr]
    cutoff = time.monotonic() - 15 * 60
    while q and q[0] < cutoff:
        q.popleft()
    return len(q) >= settings().login_attempts


def _start_session(s, user: User, client: str):
    token = secrets.token_urlsafe(32)
    s.add(
        AuthSession(
            token_hash=_hash(token),
            user_id=user.id,
            client=client,
            expires_at=_now() + timedelta(days=settings().session_days),
        )
    )
    res = jsonify(user=_user(user), token=token if client == "app" else None)
    if client == "web":
        res.set_cookie(
            COOKIE,
            token,
            max_age=settings().session_days * 86400,
            httponly=True,
            samesite="Lax",
            secure=settings().secure_cookies,
            path="/",
        )
    return res


def _users_exist(s) -> bool:
    return bool(s.scalar(select(func.count(User.id))))


class SignupIn(SetupIn):
    household_name: str = Field(default="Home", min_length=1, max_length=80)


@api.get("/auth/status")
def auth_status():
    with db().session() as s:
        return jsonify(setup_needed=not _users_exist(s), signup_open=settings().signup == "open")


@api.post("/auth/setup")
def setup():
    """First start: create the owner. Refused once any account exists."""
    data = body(SetupIn)
    with db().session() as s:
        if _users_exist(s):
            raise ApiError(409, "setup_done", "Fooddex is already set up. Sign in instead.")
        home = households.for_new_owner(s, settings())
        u = User(
            household_id=home.id,
            username=data.username.lower(),
            display_name=data.display_name,
            password_hash=generate_password_hash(data.password),
            role="owner",
        )
        s.add(u)
        s.flush()
        audit.info("setup owner", extra={"audit": True, "user": u.id})
        return _start_session(s, u, data.client), 201


@api.post("/auth/signup")
def signup():
    """A new household with its owner, on a server that takes sign-ups (FOODDEX_SIGNUP=open).

    Others join an existing household by invite link, never here. Counted like failed sign-ins per address,
    so one address can't make households in bulk.
    """
    if settings().signup != "open":
        raise ApiError(403, "signup_closed", "This server doesn't take new households. Ask for an invite link.")
    data = body(SignupIn)
    key = f"signup:{request.remote_addr or '?'}"
    if _limited(key):
        raise ApiError(429, "too_many_attempts", "Too many new households from here. Wait 15 minutes.")
    with db().session() as s:
        if s.scalar(select(User).where(User.username == data.username.lower())):
            raise ApiError(409, "username_taken", "That username is taken")
        _failures[key].append(time.monotonic())
        home = households.create(s, settings(), name=data.household_name.strip())
        u = User(
            household_id=home.id,
            username=data.username.lower(),
            display_name=data.display_name,
            password_hash=generate_password_hash(data.password),
            role="owner",
        )
        s.add(u)
        s.flush()
        audit.info("signup", extra={"audit": True, "user": u.id, "household": home.id})
        return _start_session(s, u, data.client), 201


@api.post("/auth/login")
def login():
    data = body(LoginIn)
    # Counted per address and per account, so changing addresses doesn't help guess one password.
    keys = [f"ip:{request.remote_addr or '?'}", f"user:{data.username.lower()}"]
    if any(_limited(k) for k in keys):
        raise ApiError(429, "too_many_attempts", "Too many failed sign-ins. Wait 15 minutes.")
    with db().session() as s:
        u = s.scalar(select(User).where(User.username == data.username.lower()))
        if not u or not check_password_hash(u.password_hash, data.password):
            for k in keys:
                _failures[k].append(time.monotonic())
            raise ApiError(401, "wrong_credentials", "Wrong username or password")
        _failures.pop(keys[0], None)
        return _start_session(s, u, data.client)


@api.post("/auth/logout")
def logout():
    with db().session() as s:
        sess = s.get(AuthSession, g.session_id)
        if sess:
            s.delete(sess)
    res = jsonify(ok=True)
    res.delete_cookie(COOKIE, path="/")
    return res


@api.get("/auth/me")
def me():
    return jsonify(user=g.user)


@api.patch("/auth/me")
def update_me():
    data = body(ProfileIn)
    with db().session() as s:
        u = s.get(User, g.user["id"])
        u.display_name = data.display_name.strip() or u.display_name
        return jsonify(user=_user(u))


@api.post("/auth/password")
def change_password():
    """Needs the current password. Every other browser and phone of this account is signed out."""
    data = body(PasswordIn)
    key = f"user:{g.user['username']}"
    if _limited(key):
        raise ApiError(429, "too_many_attempts", "Too many failed sign-ins. Wait 15 minutes.")
    with db().session() as s:
        u = s.get(User, g.user["id"])
        if not check_password_hash(u.password_hash, data.current_password):
            _failures[key].append(time.monotonic())
            raise ApiError(403, "wrong_password", "The current password is wrong")
        u.password_hash = generate_password_hash(data.new_password)
        others = s.scalars(select(AuthSession).where(AuthSession.user_id == u.id, AuthSession.id != g.session_id)).all()
        for sess in others:
            s.delete(sess)
        audit.info("password changed", extra={"audit": True, "user": u.id})
        return jsonify(signed_out=len(others))


@api.get("/auth/sessions")
def sessions():
    """The browsers and phones signed in to this account, newest first."""
    with db().session() as s:
        rows = s.scalars(
            select(AuthSession)
            .where(AuthSession.user_id == g.user["id"], AuthSession.expires_at > _now())
            .order_by(AuthSession.created_at.desc(), AuthSession.id.desc())
        ).all()
        return jsonify(
            [
                {
                    "id": r.id,
                    "client": r.client,
                    "created_at": _aware(r.created_at).isoformat(),
                    "current": r.id == g.session_id,
                }
                for r in rows
            ]
        )


@api.delete("/auth/sessions/<int:session_id>")
def revoke_session(session_id: int):
    """Sign out one of your own browsers or phones, e.g. a lost phone."""
    with db().session() as s:
        sess = s.get(AuthSession, session_id)
        if not sess or sess.user_id != g.user["id"]:
            raise ApiError(404, "not_found", "No such device")
        s.delete(sess)
    return "", 204


class HouseholdIn(In):
    name: str = Field(min_length=1, max_length=80)


@api.get("/auth/household")
def household():
    with db().session() as s:
        h = s.get(Household, g.household_id)
        return jsonify(id=h.id, name=h.name)


@api.patch("/auth/household")
def rename_household():
    """Owner only: the household's name, shown in settings."""
    if g.user["role"] != "owner":
        raise ApiError(403, "forbidden", "Only the owner can rename the household")
    data = body(HouseholdIn)
    with db().session() as s:
        h = s.get(Household, g.household_id)
        h.name = data.name.strip() or h.name
        return jsonify(id=h.id, name=h.name)


@api.get("/auth/members")
def members():
    with db().session() as s:
        rows = s.scalars(select(User).order_by(User.role.desc(), User.display_name)).all()
        return jsonify([_user(u) for u in rows])


@api.delete("/auth/members/<int:user_id>")
def remove_member(user_id: int):
    """Owner only: remove someone from the household. Their devices are signed out."""
    if g.user["role"] != "owner":
        raise ApiError(403, "forbidden", "Only the owner can remove members")
    if user_id == g.user["id"]:
        raise ApiError(409, "is_owner", "The owner can't remove themselves")
    with db().session() as s:
        u = s.get(User, user_id)
        if not u:
            raise ApiError(404, "not_found", "No such member")
        for sess in s.scalars(select(AuthSession).where(AuthSession.user_id == u.id)).all():
            s.delete(sess)
        s.delete(u)
        audit.info("member removed", extra={"audit": True, "user": g.user["id"], "removed": user_id})
    return "", 204


@api.post("/auth/invites")
def create_invite():
    """Owner only: a one-time link for another household member, valid for a week."""
    if g.user["role"] != "owner":
        raise ApiError(403, "forbidden", "Only the owner can invite")
    token = secrets.token_urlsafe(24)
    with db().session() as s:
        s.add(
            Invite(
                token_hash=_hash(token),
                created_by=g.user["id"],
                expires_at=_now() + timedelta(days=settings().invite_days),
            )
        )
    return jsonify(token=token, path=f"/invite/{token}"), 201


@api.post("/auth/accept")
def accept_invite():
    data = body(AcceptIn)
    with db().session() as s:
        inv = s.scalar(select(Invite).where(Invite.token_hash == _hash(data.token)))
        if not inv or inv.used_at or _aware(inv.expires_at) < _now():
            raise ApiError(410, "invite_invalid", "This invite link has expired or was used")
        if s.scalar(select(User).where(User.username == data.username.lower())):
            raise ApiError(409, "username_taken", "That username is taken")
        u = User(
            household_id=inv.household_id,
            username=data.username.lower(),
            display_name=data.display_name,
            password_hash=generate_password_hash(data.password),
            role="member",
        )
        s.add(u)
        inv.used_at = _now()
        s.flush()
        audit.info("invite accepted", extra={"audit": True, "user": u.id})
        return _start_session(s, u, data.client), 201


def register(app: Flask) -> None:
    @app.before_request
    def require_session():
        if not request.path.startswith("/api/") or request.endpoint in PUBLIC:
            return None
        header = request.headers.get("Authorization", "")
        bearer = header[7:] if header.startswith("Bearer ") else None
        token = bearer or request.cookies.get(COOKIE)
        if not token:
            return _unauthorized()
        if not bearer and request.method not in ("GET", "HEAD", "OPTIONS") and not request.headers.get(CSRF_HEADER):
            return jsonify(error={"code": "csrf", "message": "Missing X-Fooddex header"}), 403
        with db().session() as s:
            sess = s.scalar(select(AuthSession).where(AuthSession.token_hash == _hash(token)))
            if not sess or _aware(sess.expires_at) < _now():
                return _unauthorized()
            # Sliding expiry, written at most once a day.
            renew = _now() + timedelta(days=settings().session_days)
            if renew - _aware(sess.expires_at) > timedelta(days=1):
                sess.expires_at = renew
            g.user = _user(sess.user)
            g.session_id = sess.id
            # From here on, every database session in this request sees only this household (fooddex.db).
            g.household_id = sess.user.household_id
        return None

    @app.after_request
    def audit_writes(res):
        if (
            request.path.startswith("/api/")
            and request.method in ("POST", "PUT", "PATCH", "DELETE")
            and res.status_code < 400
        ):
            user = getattr(g, "user", None)
            audit.info(
                "write",
                extra={
                    "audit": True,
                    "user": user["id"] if user else None,
                    "method": request.method,
                    "path": request.path,
                    "status": res.status_code,
                },
            )
        return res


def _unauthorized():
    return jsonify(error={"code": "unauthorized", "message": "Sign in first"}), 401
