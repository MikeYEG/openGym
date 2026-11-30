// The remembered-accounts list (account-switch.js, docs/dev/QUICK_SWITCH.md): what a cookie value
// holds once verified, and how adding, removing and time change it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createKeyring, isLocalAddress } from '../account-switch.js';

const DAY = 86400000;
const clock = (t = Date.UTC(2026, 10, 30)) => { const c = () => c.t; c.t = t; return c; };

test('an entry round-trips with its version, time and lock', () => {
  const now = clock();
  const k = createKeyring({ secret: 'a'.repeat(64), now });
  const list = k.put(k.put([], { uid: 'u1', sv: 3, locked: true }), { uid: 'u2', sv: 0 });
  const back = k.parse(k.serialize(list));
  const byUid = Object.fromEntries(back.map(e => [e.uid, e]));
  assert.deepEqual(byUid, {
    u1: { uid: 'u1', sv: 3, used: now.t, locked: true },
    u2: { uid: 'u2', sv: 0, used: now.t, locked: false }
  });
});

test('the newest entry comes first, and putting an account again moves it to the front', () => {
  const now = clock();
  const k = createKeyring({ secret: 's', now });
  let list = k.put([], { uid: 'a', sv: 0 });
  now.t += 1000; list = k.put(list, { uid: 'b', sv: 0 });
  now.t += 1000; list = k.put(list, { uid: 'a', sv: 0 });
  assert.deepEqual(list.map(e => e.uid), ['a', 'b']);
});

test('putting an account again keeps its lock unless a new one is given', () => {
  const k = createKeyring({ secret: 's', now: clock() });
  let list = k.put([], { uid: 'a', sv: 0, locked: true });
  list = k.put(list, { uid: 'a', sv: 0 });
  assert.equal(list[0].locked, true);
  list = k.put(list, { uid: 'a', sv: 0, locked: false });
  assert.equal(list[0].locked, false);
});

test('past the cap the least recently used entry goes', () => {
  const now = clock();
  const k = createKeyring({ secret: 's', max: 3, now });
  let list = [];
  for (const uid of ['a', 'b', 'c', 'd']) { now.t += 1000; list = k.put(list, { uid, sv: 0 }); }
  assert.deepEqual(list.map(e => e.uid), ['d', 'c', 'b']);
  assert.equal(k.parse(k.serialize(list)).length, 3);
});

test('an entry unused for the idle time drops out', () => {
  const now = clock();
  const k = createKeyring({ secret: 's', idleDays: 30, now });
  const value = k.serialize(k.put([], { uid: 'a', sv: 0 }));
  now.t += 29 * DAY;
  assert.equal(k.parse(value).length, 1);
  now.t += 2 * DAY;
  assert.equal(k.parse(value).length, 0);
});

test('a forged, altered or foreign entry is dropped and the rest are kept', () => {
  const now = clock();
  const k = createKeyring({ secret: 's', now });
  const good = k.serialize(k.put([], { uid: 'a', sv: 0 }));
  const other = createKeyring({ secret: 'not-s', now }).serialize([{ uid: 'b', sv: 0, used: now.t, locked: false }]);
  // The lock flipped from locked to open, with the old signature.
  const lockedOne = k.serialize(k.put([], { uid: 'c', sv: 0, locked: true }));
  const flipped = lockedOne.replace('.l.', '.o.');
  // The version lowered, as someone would to outlive "sign out everywhere".
  const bumped = k.serialize(k.put([], { uid: 'd', sv: 5 })).replace('.5.', '.4.');
  const list = k.parse([good, other, flipped, bumped, 'junk', ''].join('~'));
  assert.deepEqual(list.map(e => e.uid), ['a']);
});

test('a session token is not an entry', () => {
  const secret = 's';
  const k = createKeyring({ secret, now: clock() });
  const payload = `a:${Date.now() + DAY}:0:c`;
  const session = payload + '.' + crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  assert.deepEqual(k.parse(session), []);
});

test('one account twice keeps only the newest', () => {
  const now = clock();
  const k = createKeyring({ secret: 's', now });
  const old = k.serialize([{ uid: 'a', sv: 0, used: now.t - 5000, locked: true }]);
  const fresh = k.serialize([{ uid: 'a', sv: 0, used: now.t, locked: false }]);
  const list = k.parse(old + '~' + fresh);
  assert.equal(list.length, 1);
  assert.equal(list[0].locked, false);
});

test('an id that is not base64url is never remembered', () => {
  const k = createKeyring({ secret: 's', now: clock() });
  assert.deepEqual(k.put([], { uid: 'a.b', sv: 0 }), []);
  assert.deepEqual(k.put([], { uid: 'a~b', sv: 0 }), []);
  assert.deepEqual(k.put([], { uid: '', sv: 0 }), []);
});

test('remove takes one account out', () => {
  const k = createKeyring({ secret: 's', now: clock() });
  const list = k.put(k.put([], { uid: 'a', sv: 0 }), { uid: 'b', sv: 0 });
  assert.deepEqual(k.remove(list, 'a').map(e => e.uid), ['b']);
});

test('an oversized cookie value is ignored', () => {
  const k = createKeyring({ secret: 's', now: clock() });
  assert.deepEqual(k.parse('x'.repeat(5000)), []);
});

test('local addresses: loopback, private ranges, link-local, IPv6 unique-local', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.20', '169.254.1.1',
    '::1', '::ffff:192.168.1.5', 'fd12:3456:789a:1::/64', 'fe80::1', '[fd00::5]', 'fe80::1%eth0']) {
    assert.equal(isLocalAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '2001:db8::1', '2a00:1450::/64', 'unknown', '', '999.1.1.1', null]) {
    assert.equal(isLocalAddress(ip), false, String(ip));
  }
});
