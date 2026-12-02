// @vitest-environment happy-dom

/* Quick account switching (ACCOUNT_SWITCH, docs/dev/QUICK_SWITCH.md): switchAccount follows the
   sign-out's rules (nothing owed is wiped unasked, a running workout is kept aside for its
   account) before the server mints the other account's session, and a refusal changes nothing
   here. A sign-out that keeps the account remembered says so to the server, also when the
   request has to be sent again at the next start. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: async () => true }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'

const clone = v => JSON.parse(JSON.stringify(v))
const w = (id, d = '2026-11-01') => ({ id, d, start: 1, end: 2, entries: [] })
const active = { id: 'run1', d: '2026-11-30', start: 1, name: 'Push', entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }] }
const OLGA = { id: 'u1', name: 'Olga' }
const PIA = { id: 'u2', name: 'Pia' }
const calls = path => api.mock.calls.filter(([p]) => p === path)

// Signed in as Olga, everything synced: the copy the server last saw.
const syncedAs = (user, S) => {
  localStorage.setItem('gym_owner', user.id)
  localStorage.setItem('gym_sync', JSON.stringify({ rev: 3, ts: S._ts }))
  useStore.setState({ S, user, ready: true })
}
const answers = (byPath = {}) => api.mockImplementation(async (p, o) => {
  if (p in byPath) { const a = byPath[p]; if (a instanceof Error) throw a; return typeof a === 'function' ? a(o) : a }
  return { ok: true }
})

beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('switchAccount', () => {
  it('switches a synced browser: the other account’s session, this copy wiped', async () => {
    syncedAs(OLGA, { ...clone(DEF), _ts: 100, workouts: [w('o1')] })
    answers({ '/api/session/switch': { user: PIA } })
    const r = await useStore.getState().switchAccount('u2')
    expect(r).toEqual({ owed: false, user: PIA })
    expect(JSON.parse(calls('/api/session/switch')[0][1].body)).toEqual({ uid: 'u2' })
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(localStorage.getItem('gym_owner')).toBeNull()
  })

  it('asks before wiping changes the server has not seen, and keeps them aside when forced', async () => {
    useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true })
    useStore.getState().setUser(OLGA)
    useStore.getState().update(s => { s.workouts = [w('o1'), w('o2', '2026-11-02')] })
    expect(useStore.getState().unsyncedChanges().owed).toBe(true)
    answers({ '/api/session/switch': { user: PIA }, '/api/data': o => (o?.method === 'PUT' ? Promise.reject(new Error('offline')) : { state: null }) })

    const asked = await useStore.getState().switchAccount('u2')
    expect(asked.owed).toBe(true)
    expect(calls('/api/session/switch')).toHaveLength(0)
    expect(useStore.getState().user).toEqual(OLGA)

    const forced = await useStore.getState().switchAccount('u2', { force: true })
    expect(forced).toMatchObject({ owed: true, stashed: true, user: PIA })
    const stash = JSON.parse(localStorage.getItem('gym_stash'))
    expect(Object.values(stash)[0].uid).toBe('u1')
    expect(Object.values(stash)[0].state.workouts.map(x => x.id).sort()).toEqual(['o1', 'o2'])
  })

  it('keeps a running workout aside for its account, and it comes back when that account does', async () => {
    syncedAs(OLGA, { ...clone(DEF), _ts: 100, active: clone(active) })
    answers({ '/api/session/switch': { user: PIA } })
    await useStore.getState().switchAccount('u2')
    expect(useStore.getState().S.active).toBeNull()

    // Olga again (her switch back): her profile from the server, and the workout she left here.
    const server = { ...clone(DEF), _ts: 200, workouts: [], _rev: 4 }
    api.mockReset()
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
    useStore.getState().setUser(OLGA, { adopt: true })
    await useStore.getState().adoptProfile(async () => true)
    expect(useStore.getState().S.active?.id).toBe('run1')
  })

  it('leaves everything as it was when the server refuses', async () => {
    syncedAs(OLGA, { ...clone(DEF), _ts: 100, workouts: [w('o1')] })
    answers({ '/api/session/switch': Object.assign(new Error('locked'), { status: 403, data: { code: 'locked' } }) })
    await expect(useStore.getState().switchAccount('u2')).rejects.toThrow('locked')
    expect(useStore.getState().user).toEqual(OLGA)
    expect(useStore.getState().S.workouts.map(x => x.id)).toEqual(['o1'])
    expect(localStorage.getItem('gym_owner')).toBe('u1')
  })

  it('signs a locked account in with its passkey proof, keeping it remembered and locked', async () => {
    syncedAs(OLGA, { ...clone(DEF), _ts: 100 })
    answers({ '/api/login/verify': { user: PIA } })
    const proof = { cid: 'c1', credential: { id: 'cred' } }
    const r = await useStore.getState().switchAccount('u2', { proof })
    expect(r.user).toEqual(PIA)
    expect(calls('/api/session/switch')).toHaveLength(0)
    expect(JSON.parse(calls('/api/login/verify')[0][1].body)).toEqual({ cid: 'c1', credential: { id: 'cred' }, remember: true, locked: true })
  })
})

describe('signing out, staying remembered', () => {
  it('sends keep, and sends it again at the next start when the request did not get through', async () => {
    syncedAs(OLGA, { ...clone(DEF), _ts: 100 })
    answers({ '/api/logout': new Error('offline') })
    await useStore.getState().signOut({ keep: true })
    expect(calls('/api/logout')[0][1].body).toBe('{"keep":true}')
    expect(localStorage.getItem('gym_logout_owed')).toBe('keep')
  })

  it('a plain sign-out still sends nothing extra', async () => {
    syncedAs(OLGA, { ...clone(DEF), _ts: 100 })
    answers()
    await useStore.getState().signOut()
    expect(calls('/api/logout')[0][1].body).toBe('{}')
  })
})
