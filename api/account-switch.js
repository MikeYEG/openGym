// Remembered accounts on one browser, for quick switching (docs/dev/QUICK_SWITCH.md).
//
// A browser that signed in with "Remember on this device" keeps a list of accounts in a second
// HttpOnly cookie. Each entry is signed here, with a key of its own derived from the instance
// secret, so an entry is never a session: it does not verify as a cookie or a Bearer anywhere
// else, and a session token does not verify as an entry. Switching to an entry asks server.js for
// a fresh session.
//
// An entry is `<uid>.<sv>.<used>.<lock>.<mac>`:
//   uid   the account id (base64url, as server.js makes them)
//   sv    the account's session version when it was remembered: "sign out everywhere" bumps it,
//         which ends the entry on every browser without a list of its own
//   used  when the entry was last added or switched to (ms, base 36): an entry unused for
//         idleDays drops out
//   lock  `o` open (a tap switches) or `l` locked (a tap asks for the account's passkey)
// Entries are joined with `~`, which base64url never uses and a cookie value may hold.
//
// Everything here is pure: what an entry is worth against the account as it stands now (deleted,
// disabled, signed out everywhere, an admin since) is server.js's question.
import crypto from 'node:crypto';

const UID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 86400000;

export function createKeyring({ secret, idleDays = 30, max = 6, now = Date.now } = {}) {
  if (!secret) throw new Error('keyring: no secret');
  const key = crypto.createHmac('sha256', secret).update('opengym/account-switch/v1').digest();
  const idleMs = Math.max(1, idleDays) * DAY;
  const mac = payload => crypto.createHmac('sha256', key).update(payload).digest('base64url');

  const encode = e => {
    const payload = `${e.uid}.${e.sv}.${Math.floor(e.used).toString(36)}.${e.locked ? 'l' : 'o'}`;
    return payload + '.' + mac(payload);
  };

  function decode(raw) {
    const parts = String(raw).split('.');
    if (parts.length !== 5) return null;
    const [uid, sv, used, lock, sig] = parts;
    const expect = mac(parts.slice(0, 4).join('.'));
    if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
    if (!UID.test(uid) || !/^\d{1,9}$/.test(sv) || !/^[0-9a-z]{1,12}$/.test(used) || (lock !== 'o' && lock !== 'l')) return null;
    return { uid, sv: +sv, used: parseInt(used, 36), locked: lock === 'l' };
  }

  // Newest first, one per account, none past its idle time or from the future, at most `max`.
  function tidy(list) {
    const t = now();
    const seen = new Set();
    return list
      .filter(e => e && e.used <= t + 60000 && t - e.used < idleMs)
      .sort((a, b) => b.used - a.used)
      .filter(e => (seen.has(e.uid) ? false : (seen.add(e.uid), true)))
      .slice(0, max);
  }

  return {
    max,
    idleDays,
    // The entries a cookie value holds, verified and tidied. Anything malformed or forged is
    // dropped on its own; the rest stay.
    parse(value) {
      if (!value || typeof value !== 'string' || value.length > 4096) return [];
      return tidy(value.split('~').slice(0, max * 4).map(decode));
    },
    serialize(list) {
      return tidy(list).map(encode).join('~');
    },
    // The account added, or moved to the front with a fresh time, keeping its lock unless one is
    // given. The oldest entry goes once there are more than `max`.
    put(list, { uid, sv, locked }) {
      if (!UID.test(String(uid))) return tidy(list);
      const had = list.find(e => e.uid === uid);
      const entry = { uid, sv: sv | 0, used: now(), locked: locked === undefined ? !!had?.locked : !!locked };
      return tidy([entry, ...list.filter(e => e.uid !== uid)]);
    },
    remove(list, uid) {
      return tidy(list.filter(e => e.uid !== uid));
    }
  };
}

// Whether an address is on the local network: loopback, the private IPv4 ranges, link-local, and
// IPv6 unique-local and link-local. Used only by ACCOUNT_SWITCH=lan, on the address limitAddress()
// in server.js has already decided to believe. Unlike net-guard.js isPrivateAddr, nothing here is
// carved out by ALLOWED_PRIVATE_IPS: that list is about where the server may send, not who calls.
export function isLocalAddress(ip) {
  const v = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(mapped ? mapped[1] : v);
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    if ([+v4[1], +v4[2], +v4[3], +v4[4]].some(n => n > 255)) return false;
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (!v.includes(':')) return false;
  if (v === '::1') return true;
  // A /64 as limitAddress() reports an IPv6 caller ("fd12:3456:789a:1::/64"): the prefix decides.
  const first = v.split(':')[0];
  if (!/^[0-9a-f]{1,4}$/.test(first)) return false;
  const hi = parseInt(first.padStart(4, '0'), 16);
  return (hi & 0xfe00) === 0xfc00 || (hi & 0xffc0) === 0xfe80;
}
