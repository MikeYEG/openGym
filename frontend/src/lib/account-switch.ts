// Quick account switching on the web (ACCOUNT_SWITCH, docs/dev/QUICK_SWITCH.md): the accounts
// this browser remembers, and the server calls about them. The list itself lives in an HttpOnly
// cookie the page never sees; GET /api/session/accounts says what is in it. Moving between
// accounts is useStore's switchAccount; the screens are components/AccountSwitch.jsx.
import { api } from './api.js'
import { t } from './i18n.js'

/** One account this browser remembers. A locked one asks for a sign-in on a switch. */
export interface RememberedAccount {
  uid: string
  name: string
  locked: boolean
  current: boolean
}

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

/** Whether this server offers switching: `account_switch` in GET /api/config ('on' or 'lan'). */
export const switchOn = (config: { account_switch?: unknown } | null | undefined): boolean =>
  config?.account_switch === 'on' || config?.account_switch === 'lan'

/**
 * The remembered accounts, the one signed in first and then as the server listed them (most
 * recently used first). `[]` when the server has none for this browser, does not answer, or
 * has switching off.
 */
export async function rememberedAccounts(): Promise<RememberedAccount[]> {
  try { return orderAccounts((await api('/api/session/accounts'))?.accounts) } catch { return [] }
}

/** The list as the screens show it: well-formed entries only, the current account first. */
export function orderAccounts(list: unknown): RememberedAccount[] {
  if (!Array.isArray(list)) return []
  const ok = list.flatMap((a: unknown): RememberedAccount[] =>
    isMap(a) && typeof a.uid === 'string' && a.uid && typeof a.name === 'string'
      ? [{ uid: a.uid, name: a.name, locked: !!a.locked, current: !!a.current }] : [])
  return [...ok.filter(a => a.current), ...ok.filter(a => !a.current)]
}

/** The other accounts a signed-in browser can move to. */
export const othersOf = (list: RememberedAccount[] | null | undefined): RememberedAccount[] => (list || []).filter(a => !a.current)

/** Takes one account out of this browser's list. Signed out too: the sign-in screen's tiles. */
export const forgetAccount = (uid: string): Promise<unknown> => api('/api/session/forget', { method: 'POST', body: JSON.stringify({ uid }) })

/** For a browser that is signed out: the switch alone, answering with the account's user. */
export async function switchSignedOut(uid: string): Promise<{ id: string; name: string }> {
  return (await api('/api/session/switch', { method: 'POST', body: JSON.stringify({ uid }) })).user
}

/** A switch or a locked account's sign-in the server refused, in the UI language. */
export function switchError(e: unknown): string {
  const data = isMap(e) ? e.data : null
  switch (isMap(data) ? data.code : null) {
    case 'not-local': return t('Switching accounts works only on your home network.')
    case 'not-remembered': return t('That account is no longer remembered on this device. Sign in to it instead.')
    case 'other-account': return t('That passkey belongs to another account.')
    case 'disabled': return t('This account has been disabled.')
    case 'challenge-expired': return t('That took a little too long. Give it another go.')
  }
  return t('Couldn’t switch accounts.')
}
