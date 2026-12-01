/* Quick account switching (ACCOUNT_SWITCH, account-switch.js, docs/dev/QUICK_SWITCH.md): the
   remembered-accounts cookie as a browser carries it through sign-in, switch, sign-out and
   "sign out everywhere", and what a switched-in session may not do. Real server.js in a child,
   the same harness as server-password.test.js. Each browser is a small cookie jar. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../password.js';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'http://localhost:8080';
const GOOD = 'correct horse battery staple';
let pwHash;
before(async () => { pwHash ??= await hashPassword(GOOD); });

async function startServer(t, { env = {}, users = [], creds = [] } = {}) {
  pwHash ??= await hashPassword(GOOD);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-switch-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users, creds, subs: [], invites: [] }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost', PASSWORD_LOGIN: '1',
      TRUST_PROXY: '1', INVITE_ONLY: '', ADMIN_UIDS: '', AUDIT_LOG: '1', ACCOUNT_SWITCH: 'on', ...env
    }
  });
  const h = { log: '' };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const api = `http://127.0.0.1:${await boundPort(child, () => h.log)}`;
  // A browser: its cookies, kept the way a browser keeps them (a Max-Age=0 removes one).
  h.browser = (ip = '198.51.100.1') => {
    const jar = new Map();
    const b = {
      jar,
      async req(method, p, { body, headers = {} } = {}) {
        const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
        const r = await fetch(api + p, {
          method,
          headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
        for (const c of r.headers.getSetCookie()) {
          const [pair] = c.split(';');
          const i = pair.indexOf('=');
          const name = pair.slice(0, i), value = pair.slice(i + 1);
          if (/Max-Age=0/.test(c) || !value) jar.delete(name); else jar.set(name, value);
        }
        return { status: r.status, body: await r.json() };
      },
      login: (name, extra = {}) => b.req('POST', '/api/login/password', { body: { name, password: GOOD, ...extra } }),
      accounts: async () => (await b.req('GET', '/api/session/accounts')).body.accounts,
      me: async () => (await b.req('GET', '/api/me')).body.user?.name ?? null
    };
    return b;
  };
  h.bare = (method, p, headers = {}) => fetch(api + p, { method, headers });
  h.db = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  h.audit = () => { try { return fs.readFileSync(path.join(dataDir, 'audit.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  return h;
}
const user = (id, name, extra = {}) => ({ id, name, created: new Date().toISOString(), pw: { h: pwHash, set: new Date().toISOString() }, ...extra });
const family = () => [user('ana1', 'Ana'), user('ben1', 'Ben'), user('cat1', 'Cat')];

test('off by default: every session route is a 404, config says nothing, a sign-in remembers nothing', async t => {
  const h = await startServer(t, { env: { ACCOUNT_SWITCH: '' }, users: family() });
  const b = h.browser();
  assert.equal((await b.login('Ana', { remember: true })).status, 200);
  assert.equal(b.jar.has('gymkeys'), false);
  for (const [m, p] of [['GET', '/api/session/accounts'], ['POST', '/api/session/switch'], ['POST', '/api/session/forget']]) {
    assert.equal((await b.req(m, p, { body: m === 'GET' ? undefined : { uid: 'ana1' } })).status, 404, `${m} ${p}`);
  }
  assert.equal('account_switch' in (await b.req('GET', '/api/config')).body, false);
});

test('remembered accounts are listed, and a tap switches between them without a password', async t => {
  const h = await startServer(t, { users: family() });
  const b = h.browser();
  assert.equal((await b.req('GET', '/api/config')).body.account_switch, 'on');
  await b.login('Ana', { remember: true });
  await b.login('Ben', { remember: true });
  await b.login('Cat');   // not remembered
  assert.equal(await b.me(), 'Cat');
  const list = await b.accounts();
  assert.deepEqual(list.map(a => [a.name, a.locked, a.current]).sort(), [['Ana', false, false], ['Ben', false, false]]);

  const sw = await b.req('POST', '/api/session/switch', { body: { uid: 'ana1' } });
  assert.equal(sw.status, 200);
  assert.equal(sw.body.user.name, 'Ana');
  assert.equal(await b.me(), 'Ana');
  assert.equal((await b.accounts()).find(a => a.name === 'Ana').current, true);
  // The list is newest first: Ana was used last.
  assert.equal((await b.accounts())[0].name, 'Ana');
  const ev = h.audit().filter(r => r.ev === 'auth.switch');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].uid, 'ana1');
  assert.match(ev[0].msg, /from Cat/);

  // Not in the list, or not an account at all.
  assert.equal((await b.req('POST', '/api/session/switch', { body: { uid: 'cat1' } })).body.code, 'not-remembered');
  assert.equal((await b.req('POST', '/api/session/switch', { body: { uid: 'nobody' } })).status, 404);
});

test('a locked account, and an admin whatever was asked, needs a sign-in, which can be limited to its passkeys', async t => {
  const users = [user('ana1', 'Ana', { admin: true }), user('ben1', 'Ben')];
  const creds = [{ id: 'cred-ben', userId: 'ben1', publicKey: 'x', counter: 0, transports: ['internal'] }, { id: 'cred-ana', userId: 'ana1', publicKey: 'x', counter: 0 }];
  const h = await startServer(t, { users, creds });
  const b = h.browser();
  await b.login('Ana', { remember: true });                 // an admin: locked though not asked
  await b.login('Ben', { remember: true, locked: true });
  assert.deepEqual((await b.accounts()).map(a => a.locked), [true, true]);
  for (const uid of ['ana1', 'ben1']) {
    const r = await b.req('POST', '/api/session/switch', { body: { uid } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'locked');
  }
  assert.equal(await b.me(), 'Ben');

  // login/options for a remembered account lists its passkeys only; for anyone else, none.
  const mine = await b.req('POST', '/api/login/options', { body: { account: 'ben1' } });
  assert.deepEqual(mine.body.options.allowCredentials.map(c => c.id), ['cred-ben']);
  const stranger = h.browser('198.51.100.9');
  const theirs = await stranger.req('POST', '/api/login/options', { body: { account: 'ben1' } });
  assert.deepEqual(theirs.body.options.allowCredentials, []);
  // A challenge made for Ben does not sign in Ana's passkey.
  const wrong = await b.req('POST', '/api/login/verify', { body: { cid: mine.body.cid, credential: { id: 'cred-ana' } } });
  assert.equal(wrong.body.code, 'other-account');
});

test('signing out takes the account out of the list, unless it asks to stay', async t => {
  const h = await startServer(t, { users: family() });
  const b = h.browser();
  await b.login('Ana', { remember: true });
  await b.login('Ben', { remember: true });
  await b.req('POST', '/api/logout', { body: { keep: true } });
  assert.equal(await b.me(), null);
  assert.deepEqual((await b.accounts()).map(a => a.name).sort(), ['Ana', 'Ben']);
  // Signed out, the tile still switches.
  assert.equal((await b.req('POST', '/api/session/switch', { body: { uid: 'ben1' } })).status, 200);
  await b.req('POST', '/api/logout', { body: {} });
  assert.deepEqual((await b.accounts()).map(a => a.name), ['Ana']);
  // Forget works signed out too.
  await b.req('POST', '/api/session/forget', { body: { uid: 'ana1' } });
  assert.deepEqual(await b.accounts(), []);
  assert.equal(b.jar.has('gymkeys'), false);
});

test('signing out everywhere, disabling or deleting an account ends its entry in every browser', async t => {
  const users = [...family(), user('own1', 'Owner', { admin: true })];
  const h = await startServer(t, { users, env: { ADMIN_UIDS: 'own1' } });
  const home = h.browser();
  await home.login('Ana', { remember: true });
  await home.login('Ben', { remember: true });
  await home.login('Cat', { remember: true });
  // Ben signs out everywhere from his own phone's browser.
  const phone = h.browser('198.51.100.2');
  await phone.login('Ben');
  assert.equal((await phone.req('POST', '/api/logout/all', { body: {} })).status, 200);
  // The owner disables Cat.
  const admin = h.browser('198.51.100.3');
  await admin.login('Owner');
  assert.equal((await admin.req('POST', '/api/admin/user/disable', { body: { id: 'cat1', disabled: true } })).status, 200);
  assert.deepEqual((await home.accounts()).map(a => a.name), ['Ana']);
  assert.equal((await home.req('POST', '/api/session/switch', { body: { uid: 'ben1' } })).body.code, 'not-remembered');
  // The owner deletes Ana: nothing is left to switch to.
  assert.equal((await admin.req('POST', '/api/admin/user/delete', { body: { id: 'ana1' } })).status, 200);
  assert.deepEqual(await home.accounts(), []);
  assert.equal(home.jar.has('gymkeys'), false);
});

test('a switched-in session is never a phone token, asks proof for every kind of token, and ends once its account is made an admin', async t => {
  const users = [user('ana1', 'Ana'), user('own1', 'Owner', { admin: true })];
  const h = await startServer(t, { users, env: { ADMIN_UIDS: 'own1', MCP: '1' } });
  const b = h.browser();
  await b.login('Ana', { remember: true });
  await b.req('POST', '/api/logout', { body: { keep: true } });
  await b.req('POST', '/api/session/switch', { body: { uid: 'ana1' } });
  const sid = b.jar.get('gymsid');

  // Replayed as a Bearer near the end of its life or not, /api/me hands out no new token.
  const me = await (await h.bare('GET', '/api/me', { Authorization: 'Bearer ' + sid })).json();
  assert.equal(me.user.name, 'Ana');
  assert.equal('token' in me, false);

  // An API token asks for the password first.
  const scopes = { workouts: 'view' };
  const bare = await b.req('POST', '/api/tokens', { body: { name: 'x', scopes } });
  assert.equal(bare.status, 403);
  assert.equal(bare.body.code, 'current-required');
  const proved = await b.req('POST', '/api/tokens', { body: { name: 'x', scopes, current: GOOD } });
  assert.equal(proved.status, 200, JSON.stringify(proved.body));

  // The calendar feed is a token too, and so is an assistant's connection.
  const cal = await b.req('POST', '/api/calendar', { body: {} });
  assert.equal(cal.body.code, 'current-required');
  assert.equal((await b.req('POST', '/api/calendar', { body: { current: GOOD } })).status, 200);
  const connect = await b.req('POST', '/api/oauth/approve', { body: { id: 'no-such-request' } });
  assert.equal(connect.body.code, 'current-required');
  // Past the proof, the same request is answered on its merits (here: nothing to approve).
  assert.equal((await b.req('POST', '/api/oauth/approve', { body: { id: 'no-such-request', current: GOOD } })).body.code, 'expired');

  // Made admin while the switched-in session is open: that session ends, so neither the admin
  // pages nor anything else answer to it, and she is locked in the list from now on.
  const owner = h.browser('198.51.100.4');
  await owner.login('Owner');
  assert.equal((await owner.req('POST', '/api/admin/user/role', { body: { id: 'ana1', admin: true } })).status, 200);
  assert.equal((await b.req('GET', '/api/admin/users')).status, 401);
  assert.equal(await b.me(), null);
  assert.equal((await b.accounts())[0].locked, true);
});

test('a switched-in session ends once its account becomes a trainer', async t => {
  const users = [user('ana1', 'Ana'), user('own1', 'Owner', { admin: true })];
  const h = await startServer(t, { users, env: { ADMIN_UIDS: 'own1', TRAINERS: '1' } });
  const b = h.browser();
  await b.login('Ana', { remember: true });
  await b.req('POST', '/api/logout', { body: { keep: true } });
  assert.equal((await b.req('POST', '/api/session/switch', { body: { uid: 'ana1' } })).status, 200);
  assert.equal(await b.me(), 'Ana');
  const owner = h.browser('198.51.100.4');
  await owner.login('Owner');
  const made = await owner.req('POST', '/api/admin/user/trainer', { body: { id: 'ana1', free: true } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(await b.me(), null);
  assert.equal((await b.accounts())[0].locked, true);
});

test('ACCOUNT_SWITCH=lan switches only from a local address', async t => {
  const h = await startServer(t, { users: family(), env: { ACCOUNT_SWITCH: 'lan' } });
  for (const [ip, want] of [['198.51.100.7', 403], ['192.168.1.20', 200]]) {
    const b = h.browser(ip);
    await b.login('Ana', { remember: true });
    await b.req('POST', '/api/logout', { body: { keep: true } });
    const r = await b.req('POST', '/api/session/switch', { body: { uid: 'ana1' } });
    assert.equal(r.status, want, ip);
    if (want === 403) assert.equal(r.body.code, 'not-local');
  }
});

test('a cross-site switch is refused like any other state change', async t => {
  const h = await startServer(t, { users: family() });
  const b = h.browser();
  await b.login('Ana', { remember: true });
  await b.req('POST', '/api/logout', { body: { keep: true } });
  const r = await b.req('POST', '/api/session/switch', { body: { uid: 'ana1' }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(r.status, 403);
  assert.equal(await b.me(), null);
});
