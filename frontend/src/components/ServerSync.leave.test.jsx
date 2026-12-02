// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* When Disconnect, Sign out or Sign out everywhere fails, the toast says what that action was and
   what still stands: "Sign out everywhere" was the only wording, whichever one had failed. */
const mocks = vi.hoisted(() => ({ toast: null, disconnectServer: null, signOut: null, signOutAll: null, switchAccount: null }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({
    sync: null, config: null, syncNow: async () => null,
    disconnectServer: (...a) => mocks.disconnectServer(...a),
    signOut: (...a) => mocks.signOut(...a),
    signOutAll: (...a) => mocks.signOutAll(...a),
    switchAccount: (...a) => mocks.switchAccount(...a)
  })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toast(m), openSheet: vi.fn() })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/media-sync.js', () => ({ syncMedia: vi.fn() }))
vi.mock('../lib/mobile.js', () => ({ MOBILE: false }))
vi.mock('../lib/api.js', () => ({ passkeyLogin: vi.fn(), webauthnOK: () => true }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn() }))
vi.mock('../views/MobileOnboarding.jsx', () => ({ ConnectSheet: () => null }))

const { leaveServer, OwedSheet } = await import('./ServerSync.jsx')

const fail = () => vi.fn(async () => { throw new Error('boom') })
beforeEach(() => {
  mocks.toast = vi.fn()
  mocks.disconnectServer = fail()
  mocks.signOut = fail()
  mocks.signOutAll = fail()
  mocks.switchAccount = fail()
})

describe('leaving the server, when it fails', () => {
  it.each([
    ['disconnect', 'disconnectServer', 'Couldn’t disconnect. You’re still connected.'],
    ['signout', 'signOut', 'Couldn’t sign out. You’re still signed in.'],
    ['everywhere', 'signOutAll', 'Couldn’t sign out everywhere. You’re still signed in.']
  ])('%s says its own words and leaves the screen where it is', async (kind, method, line) => {
    const done = vi.fn()
    await leaveServer(kind, { exportBackup: vi.fn(), exportBackupZip: vi.fn(), done })
    expect(mocks[method]).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith(line)
    expect(done).not.toHaveBeenCalled()
  })
})

describe('the sheet that offers going ahead anyway, when that fails', () => {
  it.each([
    ['disconnect', 'disconnectServer', 'Disconnect anyway', 'Couldn’t disconnect. You’re still connected.'],
    ['signout', 'signOut', 'Sign out anyway', 'Couldn’t sign out. You’re still signed in.']
  ])('%s says its own words', async (kind, method, label, line) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(<OwedSheet kind={kind} count={2} exportBackup={vi.fn()} exportBackupZip={vi.fn()} done={vi.fn()} close={vi.fn()} />))
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent.includes(label))
    await act(async () => { btn.click() })
    expect(mocks[method]).toHaveBeenCalledWith({ force: true })
    expect(mocks.toast).toHaveBeenCalledWith(line)
    act(() => root.unmount()); host.remove()
  })
})

/* Quick account switching goes through the same question: the account it switches to, and a
   locked one's passkey proof, reach the store every time it is asked, "Switch anyway" included,
   and a refusal is the server's to word. */
describe('switching accounts through the same question', () => {
  const proof = { cid: 'c1', credential: { id: 'k' } }
  it('passes the account and the proof, and words a refusal', async () => {
    mocks.switchAccount = vi.fn(async () => { throw Object.assign(new Error('nope'), { status: 403, data: { code: 'not-local' } }) })
    const done = vi.fn()
    await leaveServer('switch', { exportBackup: vi.fn(), exportBackupZip: vi.fn(), done, opts: { uid: 'u2', proof } })
    expect(mocks.switchAccount).toHaveBeenCalledWith('u2', { uid: 'u2', proof })
    expect(mocks.toast).toHaveBeenCalledWith('Switching accounts works only on your home network.')
    expect(done).not.toHaveBeenCalled()
  })
  it('hands the result on once switched', async () => {
    mocks.switchAccount = vi.fn(async () => ({ owed: false, user: { id: 'u2', name: 'Pia' } }))
    const done = vi.fn()
    await leaveServer('switch', { exportBackup: vi.fn(), exportBackupZip: vi.fn(), done, opts: { uid: 'u2' } })
    expect(done).toHaveBeenCalledWith({ owed: false, user: { id: 'u2', name: 'Pia' } })
  })
  it('"Switch anyway" keeps the account it was switching to', async () => {
    mocks.switchAccount = vi.fn(async () => ({ owed: true, count: 1, stashed: true, user: { id: 'u2', name: 'Pia' } }))
    const done = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(<OwedSheet kind="switch" opts={{ uid: 'u2' }} count={1} exportBackup={vi.fn()} exportBackupZip={vi.fn()} done={done} close={vi.fn()} />))
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Switch anyway'))
    await act(async () => { btn.click() })
    expect(mocks.switchAccount).toHaveBeenCalledWith('u2', { uid: 'u2', force: true })
    expect(done).toHaveBeenCalledTimes(1)
    act(() => root.unmount()); host.remove()
  })
})
