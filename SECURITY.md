# Security

Fooddex runs one household's server, and that server may face the internet. Report a vulnerability
privately through GitHub's "Report a vulnerability" on this repository, not in a public issue.

## Sign-in

Local accounts (handbook decision 0020): the first account is created at setup and is the owner;
others join by an invite link that works once, for 7 days.

- Passwords are hashed with scrypt; at least 10 characters.
- Sessions last 30 days from last use and are stored only as a SHA-256 hash.
  Browsers get an HttpOnly, SameSite=Lax cookie; the Android app keeps a bearer token in secure storage.
- Cookie writes need the `X-Fooddex` header, which blocks cross-site requests (CSRF).
- Five failed sign-ins in 15 minutes, counted per address and per account, then a wait.
  Someone who knows a username can therefore make that account wait; they can't get in.
- Every write is logged as JSON with `"audit": true` and the user id.

## Offline sync

The Android app keeps a copy of the household's data and sends queued changes later
(`/api/sync/pull`, `/api/sync/push`).

- Same sign-in as every other call; each queued change is checked by the same rules as the normal endpoints.
- At most 200 changes and 256 KB per push; unknown change types are refused.
- Each change has an id and is applied once, so a resend after a lost answer does nothing twice.
- When two changes set the same field, the one made later wins, by the phone's stamp. A stamp more than a
  minute ahead of the server is cut back, so a phone with a wrong clock can at most win clashes from the
  next minute, and an app without stamps falls back to the order changes reach the server.
- Live updates (`/api/sync/wait`) hold one server thread per open app for up to 25 seconds and answer only
  the change counter. At most 16 apps wait at once; more get `503` and fall back to the 30-second sync.

## Running it on the internet

1. Set it up right after the first start: until the owner account exists, anyone who reaches the
   server can create it.
2. Put a reverse proxy with HTTPS in front (Caddy gets certificates by itself), expose only the
   proxy, and set `FOODDEX_SECURE_COOKIES=true` and `FOODDEX_PROXY_HOPS=1` so sign-in limits see
   the real client address.
3. Run one container (one worker process), so the sign-in limits are shared by every request.

MFA for the owner is not there yet; until it is, use a long password and keep invites to the household.
