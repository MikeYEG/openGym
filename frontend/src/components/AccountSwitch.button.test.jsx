// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* The switch button in the Home header: there only for a signed-in browser on a server that
   offers switching, and a tap reads the remembered accounts afresh and opens the account sheet. */
const mocks = vi.hoisted(() => ({ state: null, accounts: null, menuSheet: null }))
vi.mock('../store/useStore.js', () => {
  const snap = () => mocks.state
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: vi.fn() })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({
  api: async path => { if (path === '/api/session/accounts') return { accounts: mocks.accounts() }; throw new Error('unexpected ' + path) },
  webauthnOK: () => true, passkeyAssertion: vi.fn(), passkeyLogin: vi.fn(),
}))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn(), menuSheet: o => mocks.menuSheet(o), confirmSheet: vi.fn() }))
vi.mock('./ServerSync.jsx', () => ({ leaveServer: vi.fn() }))
vi.mock('./PasswordAuth.jsx', () => ({ passwordOn: () => false, openPasswordSignIn: vi.fn() }))
vi.mock('./backup-export.js', () => ({ exportBackup: vi.fn(), exportBackupZip: vi.fn() }))

const { SwitchAccountButton } = await import('./AccountSwitch.jsx')

let host, root
const render = async () => {
  host = document.createElement('div'); document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<SwitchAccountButton />))
  return host.querySelector('button')
}
beforeEach(() => {
  root?.unmount(); host?.remove()
  mocks.state = { config: { account_switch: 'on' }, user: { id: 'u1', name: 'Olga' } }
  mocks.accounts = () => [{ uid: 'u1', name: 'Olga', current: true }, { uid: 'u2', name: 'Pia', locked: true }]
  mocks.menuSheet = vi.fn()
})

describe('SwitchAccountButton', () => {
  it('is not there when the server does not offer switching', async () => {
    mocks.state = { ...mocks.state, config: { account_switch: 'off' } }
    expect(await render()).toBeNull()
  })

  it('is not there signed out', async () => {
    mocks.state = { ...mocks.state, user: null }
    expect(await render()).toBeNull()
  })

  it('opens the account sheet with the list as it is at the tap', async () => {
    const btn = await render()
    expect(btn.getAttribute('aria-label')).toBe('Switch account')
    mocks.accounts = () => [{ uid: 'u1', name: 'Olga', current: true }, { uid: 'u3', name: 'Max' }]
    await act(async () => { btn.click() })
    expect(mocks.menuSheet).toHaveBeenCalledTimes(1)
    const labels = mocks.menuSheet.mock.calls[0][0].items.map(i => i.label)
    expect(labels).toEqual(['Olga', 'Max', 'Add another account', 'Remove from this device'])
  })
})
