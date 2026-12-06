"""Seal small secrets (a member's Open Food Facts password) before they go into the database.

Fernet (AES-128-CBC + HMAC-SHA256) with a key kept outside the database: FOODDEX_SECRET_KEY when set,
otherwise a key file the server makes on first use (FOODDEX_SECRET_KEY_FILE, 0600). A copy of the
database alone, such as a dump or a backup, then shows no password. Lose the key and the sealed values
can't be read: members connect their account again.
"""

import os
import threading

from cryptography.fernet import Fernet, InvalidToken

from fooddex.config import Settings

_lock = threading.Lock()


class Unreadable(Exception):
    """Sealed with another key (the key was changed or lost)."""


def _key(cfg: Settings) -> bytes:
    if cfg.secret_key:
        return cfg.secret_key.encode()
    path = cfg.secret_key_file
    with _lock:
        if not os.path.exists(path):
            os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(Fernet.generate_key())
        with open(path, "rb") as f:
            return f.read().strip()


def seal(cfg: Settings, text: str) -> str:
    return Fernet(_key(cfg)).encrypt(text.encode()).decode()


def unseal(cfg: Settings, token: str) -> str:
    try:
        return Fernet(_key(cfg)).decrypt(token.encode()).decode()
    except InvalidToken as e:
        raise Unreadable from e
