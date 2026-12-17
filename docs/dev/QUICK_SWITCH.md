# Quick account switching (web)

Status: built. Server: `api/account-switch.js`, the `/api/session/*` routes in `api/server.js`,
tests in `api/test/account-switch.test.js` and `api/test/server-account-switch.test.js`. Web app:
`frontend/src/lib/account-switch.js`, `components/AccountSwitch.jsx`,
`components/RememberChoice.jsx` and `switchAccount` in `store/useStore.js`, tests beside each.
Scope: the web app only; the phone apps and their paired bearer token are unchanged.

## What the server build settled

- `ACCOUNT_SWITCH` is **off by default** (`on` or `lan` to turn it on), like `PASSWORD_LOGIN`:
  it adds a way into every account that opts in. `ACCOUNT_SWITCH_DAYS` (default 30) is the idle
  expiry.
- An entry is signed with a key derived from the instance secret for this purpose only, so an
  entry never verifies as a session and a session never verifies as an entry. An entry carries
  the uid, the session version, when it was last used and the lock, not a session token. A
  switch mints a new session (kind `s`).
- Sign-in remembers with `remember: true` (and `locked: true`) on `POST /api/login/password` and
  `POST /api/login/verify`. Not yet on OIDC sign-in, sign-up, or device-link sign-in.
- A locked entry signs in through `POST /api/login/options` with `account: <uid>`: only that
  account's passkeys are offered, and the challenge only signs that account in. The route lists
  passkeys only for an account already in the caller's own list.
- A switched-in session: never renewed or trusted as a phone token, and every way of making a
  token (`POST /api/tokens`, `POST /api/oauth/approve`, `POST /api/calendar`) asks `proveOwner`
  (`tokenProof`). Changes to a way in, pairing and the account delete already asked it. The
  session ends (`sessionUser`) once its account must be locked, so an account made an admin,
  trainer or gym lead after a switch loses that session on every route at once.
  Integrations and the Coach credential are not gated yet.
- The audit event is `auth.switch` (beside `auth.login.ok`), with the account switched from.
- `GET /api/session/accounts` returns names, not avatars: avatars live in the synced profile, not
  in `db.json`. The app can show them from its own copy.
- A switch keeps this browser's push subscription: the boot effect in `App.jsx`
  (`syncPushSubscription`, run when the user id changes) registers it again under the account
  switched to. A sign-out drops it, like every sign-out (`dropPush`), and that includes "Add
  another account" and a locked account opened with its password, which both sign out first:
  notifications are then turned on again in Settings.
- OIDC_ONLY refuses a switch for non-admins, as it refuses their passkey and password sign-ins.

One browser remembers several accounts on the same server, and moving between them is one tap,
without signing in again. Meant for a family or household that shares a laptop or tablet. It is
built on the session system that exists today and adds no new kind of credential.

## What the web build settled

- `switchAccount(uid, { force, proof })` follows `signOut` step for step: `settle()`, refuse
  while changes are owed unless `force` keeps them aside (`stashOwed`), stop the timers, keep a
  running workout aside for its account (`stashActive`). Then `POST /api/session/switch`, or for
  a locked account `POST /api/login/verify` with the passkey proof taken before anything changed
  (`remember: true, locked: true`, so it stays remembered and locked). Then `clearLocalSession()`,
  and the caller signs in as every sign-in does (`setUser` with `adopt`, `adoptProfile`), which
  loads the account from the server and brings back what it kept aside here. No page reload.
- So a running workout does not block a switch (open question 3): it waits on this device for
  its account, as it does after a sign-out.
- The "not everything is on your server yet" sheet (`leaveServer`, `OwedSheet`) gained a
  `switch` kind and carries `opts` (the account and the proof) through every retry.
- "Add another account" is a sign-out with `keep: true`; a sign-out whose request did not get
  through is sent again at the next start with the same `keep` (`gym_logout_owed` holds `keep`).
- A locked account opens with its passkey, or with its password on the password sheet (the name
  filled in) where the server offers passwords; with both, the person picks. The password way
  signs the current account out first, keeping it remembered.
- "Remember on this device" sits under the passkey button on the sign-in screen and in the
  password sheet, with "Ask me to sign in when switching to me" once it is ticked. The sign-in
  form's choice is what is stored, locked or not, each time the account signs in remembered.
- Screens: the remembered accounts on the sign-in screen (one button each, a lock on locked ones,
  "Remove from this device"), and "Switch account" in Settings → Account, a menu sheet with the
  other accounts, "Add another account" and "Remove from this device". The same sheet opens from
  a switch button beside the gear in the Home header (`SwitchAccountButton`), shown only while
  signed in on a server that offers switching; it reads the list on each tap. The backup exports
  the "not on your server yet" sheet offers moved to `components/backup-export.js`, so a switch
  from Home offers them as Settings does. Not built: an avatar in place of the switch icon, and
  the idle return to the account picker.

## What exists today

- **Server.** A session is one signed token, `<uid>:<exp>:<sv>:<kind>[:<at>]` (`makeSession`,
  `api/server.js`), sent as the HttpOnly cookie `__Host-gymsid` (`gymsid` over plain http).
  `sessionUser` checks it on every request: a bad signature, an expired token, a disabled or
  deleted account, or a bumped `sv` (`POST /api/logout/all`) all refuse it.
- **Changes to a way in** (passkeys, password, sign-in e-mail) go through `proveOwner`, which asks
  for a passkey, the current password or a fresh provider sign-in, whatever the session.
- **Client.** One local copy of the profile (`gym_state_v1`). `clearLocalSession`
  (`frontend/src/store/useStore.js`) already removes everything one account leaves on a device:
  sync markers, media, the openNutrition link, the phone Coach's waiting proposal. Other tabs
  notice a different account taking the browser over through `gym_owner`.
- **Stashes.** Changes the server has not seen, and a running workout, can be kept aside per
  `server|uid` and come back when that account signs in here again.

So a switch is "sign out, but stay remembered" followed by "sign in without a credential".

## Server

### The remembered accounts cookie

A second cookie, `__Host-gymkeys` (`gymkeys` over plain http), HttpOnly, with the same `Secure` and
`SameSite` settings as the session cookie. It holds up to 6 signed entries, one per account:
`<uid>.<sv>.<used>.<lock>.<mac>` (see `api/account-switch.js`). An entry is not a session token;
a switch mints a new session from it.

- Each entry is checked against the account on every use: the account must exist, not be
  disabled, and still have the session version the entry carries. So signing out everywhere,
  disabling an account or deleting it also takes it out of every browser's list. No new
  revocation logic.
- Page JavaScript never sees an entry.
- Duplicate uids, tampered or expired entries and anything past the cap are dropped when the
  cookie is read, and the server writes back the cleaned list.
- 6 entries stay well under the 4 KB cookie limit.

An entry can also be **locked**: switching to it asks for a sign-in. See "Locked accounts" below.

### Routes

| Route | Does |
|---|---|
| `GET /api/session/accounts` | The valid entries as `{ uid, name, avatar, locked, current }`. No training data. Works signed out, so the sign-in screen can show the tiles. |
| `POST /api/session/switch {uid}` | When `uid` has a valid unlocked entry, sets a fresh session cookie for it. Audited as `auth.switch`. Same CSRF and origin checks as every other POST. |
| `POST /api/session/forget {uid}` | Removes one entry. |

Each goes into `api/openapi.yaml` (`openapi-routes.test.js`) and `website/api.html`
(`scripts/build-api-docs.mjs`).

### Changes to existing routes

- **Sign-in** (passkey, password, OIDC): with `remember: true` from the sign-in form, the account
  is added to the list.
- **`POST /api/logout`**: removes the current account from the list, unless `keep: true` (which a
  switch sends).
- **Web Push**: a switch moves this browser's push subscription to the account switched to, the
  way a sign-out already handles it, so the previous account's rest timer and reminders stop
  ringing here.
- **`ACCOUNT_SWITCH`**: `on`, `off`, or `lan` (see "Network restriction"). Documented in
  `docs/SELF_HOSTING.md` beside the other auth variables.

## Client

### `switchAccount(uid)` in `useStore`

1. `settle()`, then push what is owed. When changes are still owed (offline), stop and offer what
   sign-out offers today (retry, export, keep aside).
2. A workout in progress is kept aside for its account (`stashActive`) and comes back when that
   account does, as after a sign-out.
3. `stopTimers()`, then `POST /api/session/switch`.
4. `clearLocalSession()` as it is, then the normal boot, which loads the new account from
   `GET /api/data`. Other tabs follow through the existing `gym_owner` handover.

v1 keeps no local copy per account: every switch loads from the server. That leaves the tab and
ownership logic as it is. An instant, offline-capable switch (`gym_state_v1:<uid>`) is a phase 2
job, since it touches sync and tab ownership.

### Screens

- **Account sheet**, opened from the account row in Settings and the avatar in the header: the
  remembered accounts with their avatars, "Add another account" (the sign-in screen, keeping the
  current account remembered), and "Remove from this device".
- **Sign-in screen**: remembered accounts as tiles above the usual sign-in, a lock on locked ones.
- **Sign-in form**: a "Remember on this device" checkbox, off by default.
- Every new `t()` string goes into every locale pack (`scripts/check-locales.mjs`).

## Security

The risk this feature adds is physical: anyone at a shared browser can open any unlocked account
in its list. That is the point of the feature, so the controls are about who ends up in the list,
what a switched-in session can do, and how long an entry lasts.

1. **Opt in.** An account is remembered only when its owner ticks "Remember on this device" while
   signing in there. Nobody is put in the list by someone else.
2. **Locked accounts.** An account can choose "Ask for my passkey when switching to me". Its entry
   is marked locked, and tapping it starts a passkey sign-in limited to that account
   (`allowCredentials`). Trainer, gym lead and admin accounts are always locked, enforced by the
   server from the role.
3. **Switched-in sessions are limited.** `proveOwner` already guards changes to a way in. A
   session minted by a switch is marked as such (a new `kind`), and these also ask for fresh proof
   in it: deleting the account, creating or changing API tokens, connecting integrations, and every
   `/api/admin/*` route.
4. **Entries expire.** An entry unused for 30 days drops out of the list, separately from
   `SESSION_DAYS`.
5. **Idle return** (per device, off by default): after a set time without use, the browser goes
   back to the account picker. Meant for a family tablet.
6. **Visible trail.** Each switch is audited (`auth.switch`) and shown under Account → Devices
   as "Switched in from this browser", so misuse can be spotted.

### Network restriction (optional)

`ACCOUNT_SWITCH=lan` allows `POST /api/session/switch` only from private addresses. It is an
operator option on top of the controls above, not a replacement:

- It does not address the main risk, since a person at the shared device is on the LAN.
- It stops switching only while a laptop is away from home, and that laptop still holds the
  session it was signed in with.
- It depends on `clientIp()` seeing the real address. Behind a reverse proxy or a Cloudflare
  tunnel that needs the proxy trust set up correctly (see the `REAL_IP_FROM` work in #1554), and
  getting it wrong either blocks everyone or lets everyone through.

### Considered and set aside: local-only profiles

Profiles kept only in the browser, with no server account, remove the remote takeover risk but not
the shared-device one, and lose sync, backups and the phone apps. Not worth it.

## Family profiles (later)

- **Managed profiles**: a child account with no passkey or password, reachable only through a
  parent's remembered list. Admin-created accounts (`POST /api/admin/user/create` in #1619) cover
  creating them; that part could be split out of #1619 on its own.
- **Group logging**: #1619's group sessions (one person logs a workout for several people) fit
  beside this and do not depend on it.

## Tests

- `api/test`: parsing the list (duplicates, tampered, expired, bumped `sv`, disabled, deleted,
  over the cap, locked entries), `switch` and `forget`, each sign-in route adding with `remember`,
  `logout` with and without `keep`, the extra proof in a switched-in session, `ACCOUNT_SWITCH=off`
  and `lan`.
- `frontend`: `switchAccount` with owed changes, during a workout, the clean path, a second tab
  following the switch, and the push subscription moving.

## Open questions

1. `ACCOUNT_SWITCH` default: settled, off (see above).
2. Locked accounts: passkey only, or also a short PIN per profile? A PIN is easier for children
   but is a new credential to store hashed and rate-limit.
3. A running workout: settled, kept aside for its account (see above).
4. The cap of 6 and the 30-day expiry: right numbers, or settings?
