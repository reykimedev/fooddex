# Security

Fooddex runs in one household's own network. Report a vulnerability privately through GitHub's
"Report a vulnerability" on this repository, not in a public issue.

## Sign-in

Local accounts (handbook decision 0020): the first account is created at setup and is the owner;
others join by an invite link that works once, for 7 days.

- Passwords are hashed with scrypt; at least 10 characters.
- Sessions last 30 days from last use and are stored only as a SHA-256 hash.
  Browsers get an HttpOnly, SameSite=Lax cookie; the Android app keeps a bearer token in secure storage.
- Cookie writes need the `X-Fooddex` header, which blocks cross-site requests (CSRF).
- Five failed sign-ins per address in 15 minutes, then a wait.
- Every write is logged as JSON with `"audit": true` and the user id.

Serve it over HTTPS (set `FOODDEX_SECURE_COOKIES=true`) if it is reachable from outside your home
network. MFA for the owner is not there yet, so keep it behind a VPN until it is.
