"""Live updates: an open app waits on `GET /api/sync/wait` and pulls as soon as the household changes.

A long poll rather than a socket: plain HTTP through any proxy, the same on the phone and in the browser,
and nothing to keep when the app closes. Each waiting app holds one server thread, so the number of
waiters is capped; an app that finds the server full just keeps its 30-second sync.

Commits in this process wake the waiters at once (see `fooddex.sync._committed`). Each waiter also reads
the counter again every few seconds, so a change from another process is seen too, a little later.
"""

import threading
import time
from collections.abc import Callable

# Waiting apps at once. The server runs gunicorn with 32 threads (Dockerfile); the rest serve normal calls.
MAX_WAITING = 16
# The longest a wait lasts. Below the 30 to 60 second idle timeout of common proxies.
MAX_WAIT_SECONDS = 25
# How often a waiter reads the counter again without being woken.
RECHECK_SECONDS = 5.0


class Full(Exception):
    """Too many apps waiting already."""


class Changes:
    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._seq = 0
        self.waiting = 0

    def changed(self, rev: int) -> None:
        with self._cond:
            self._seq += 1
            self._cond.notify_all()

    def wait(self, since: int, seconds: float, read: Callable[[], int]) -> int:
        """The counter once it is past `since`, or after `seconds` whatever it is."""
        with self._cond:
            if self.waiting >= MAX_WAITING:
                raise Full
            self.waiting += 1
        try:
            deadline = time.monotonic() + seconds
            while True:
                with self._cond:
                    seq = self._seq
                rev = read()
                left = deadline - time.monotonic()
                if rev > since or left <= 0:
                    return rev
                with self._cond:
                    if self._seq == seq:
                        self._cond.wait(min(left, RECHECK_SECONDS))
        finally:
            with self._cond:
                self.waiting -= 1


changes = Changes()
