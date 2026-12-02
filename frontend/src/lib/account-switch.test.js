import { describe, expect, it, vi } from 'vitest'

vi.mock('./api.js', async orig => ({ ...(await orig()), api: vi.fn() }))

import { api, rememberBody } from './api.js'
import { switchOn, orderAccounts, othersOf, rememberedAccounts, switchError } from './account-switch.js'

describe('switchOn', () => {
  it('is on for on and lan only', () => {
    expect(switchOn({ account_switch: 'on' })).toBe(true)
    expect(switchOn({ account_switch: 'lan' })).toBe(true)
    expect(switchOn({ account_switch: 'off' })).toBe(false)
    expect(switchOn({})).toBe(false)
    expect(switchOn(null)).toBe(false)
  })
})

describe('orderAccounts', () => {
  it('puts the signed-in account first and keeps the server’s order for the rest', () => {
    const list = [{ uid: 'a', name: 'A' }, { uid: 'b', name: 'B', current: true }, { uid: 'c', name: 'C', locked: true }]
    expect(orderAccounts(list).map(a => a.uid)).toEqual(['b', 'a', 'c'])
    expect(orderAccounts(list)[2]).toEqual({ uid: 'c', name: 'C', locked: true, current: false })
  })
  it('drops anything malformed, and is empty for no list', () => {
    expect(orderAccounts([null, { uid: '', name: 'x' }, { uid: 'a' }, { uid: 'b', name: 'B' }]).map(a => a.uid)).toEqual(['b'])
    expect(orderAccounts(undefined)).toEqual([])
  })
  it('othersOf leaves the signed-in account out', () => {
    expect(othersOf(orderAccounts([{ uid: 'a', name: 'A', current: true }, { uid: 'b', name: 'B' }])).map(a => a.uid)).toEqual(['b'])
  })
})

describe('rememberedAccounts', () => {
  it('reads the server’s list, and is empty when it cannot', async () => {
    api.mockResolvedValueOnce({ accounts: [{ uid: 'a', name: 'A' }, { uid: 'b', name: 'B', current: true }], mode: 'on', max: 6 })
    expect((await rememberedAccounts()).map(a => a.uid)).toEqual(['b', 'a'])
    api.mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404 }))
    expect(await rememberedAccounts()).toEqual([])
  })
})

describe('rememberBody', () => {
  it('sends the fields only when asked to remember', () => {
    expect(rememberBody(undefined)).toEqual({})
    expect(rememberBody({ remember: false, locked: true })).toEqual({})
    expect(rememberBody({ remember: true, locked: false })).toEqual({ remember: true })
    expect(rememberBody({ remember: true, locked: true })).toEqual({ remember: true, locked: true })
  })
})

describe('switchError', () => {
  it('words the server’s refusals, and a plain line for anything else', () => {
    const e = code => ({ data: { code } })
    for (const code of ['not-local', 'not-remembered', 'other-account', 'disabled', 'challenge-expired']) {
      expect(switchError(e(code))).not.toBe(switchError(e('whatever')))
    }
    expect(switchError(new Error('offline'))).toBe(switchError(e('whatever')))
  })
})
