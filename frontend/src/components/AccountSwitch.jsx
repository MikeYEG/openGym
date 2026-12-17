// Quick account switching on the web (ACCOUNT_SWITCH, docs/dev/QUICK_SWITCH.md): the choice to
// be remembered when signing in, the remembered accounts on the sign-in screen, and the account
// sheet a signed-in browser switches from. The list and the server calls are lib/account-switch.ts;
// moving from one signed-in account to another is useStore's switchAccount, through the same
// "not everything is on your server yet" question a sign-out asks (ServerSync.jsx leaveServer).
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { webauthnOK, passkeyAssertion, passkeyLogin } from '../lib/api.js'
import { switchOn, rememberedAccounts, othersOf, forgetAccount, switchSignedOut, switchError } from '../lib/account-switch.ts'
import { askAddDeviceData, menuSheet, confirmSheet } from '../sheets.jsx'
import { leaveServer } from './ServerSync.jsx'
import { passwordOn, openPasswordSignIn } from './PasswordAuth.jsx'
import { Button, Row } from './ui.jsx'
import Icon from './Icon.jsx'
import { exportBackup, exportBackupZip } from './backup-export.ts'

const toast = m => useUI.getState().toast(m)
// A passkey prompt the person closed is their answer, not an error.
const dismissed = e => e?.name === 'NotAllowedError' || e?.name === 'AbortError'

// The remembered accounts, read when switching is on and again whenever `version` moves.
export function useRemembered(version = 0) {
  const config = useStore(s => s.config)
  const on = switchOn(config)
  const [list, setList] = useState([])
  useEffect(() => {
    if (!on) { setList([]); return }
    let live = true
    rememberedAccounts().then(l => { if (live) setList(l) })
    return () => { live = false }
  }, [on, version])
  return { on, list }
}

// Signed in as `u` after a switch or a remembered sign-in: the steps every sign-in takes, which
// load the account from the server and bring back what this device kept aside for it.
async function arrived(u, word) {
  const st = useStore.getState()
  st.setUser(u, { adopt: true })
  await st.adoptProfile(askAddDeviceData)
  toast(word(u.name))
}
const switchedTo = name => t('Switched to {0}', name)

// A locked account: its passkey, or its password where the server offers one and this browser
// has no passkeys. With both, the person picks. `passkey()` and `password()` do the rest.
function lockedWay({ passkey, password }) {
  const config = useStore.getState().config
  const pw = passwordOn(config)
  if (!webauthnOK()) return pw ? password() : toast(t('This account asks for a passkey, and this browser has none.'))
  if (!pw) return passkey()
  menuSheet({
    title: t('Sign in to switch'),
    items: [
      { icon: 'fingerprint', label: t('Use a passkey'), onClick: passkey },
      { icon: 'key', label: t('Use a password'), onClick: password },
    ],
  })
}

/* --------------------------------------------------------------- the sign-in screen -------- */

/* The remembered accounts above the usual sign-in: one tap opens an open account, a locked one
   asks for its sign-in first. Signed out, nothing is owed and nothing runs, so a switch is just
   a sign-in. */
export function RememberedAccounts() {
  const [version, setVersion] = useState(0)
  const { on, list } = useRemembered(version)
  const [busy, setBusy] = useState(false)
  if (!on || !list.length) return null
  const open = async a => {
    if (busy) return
    if (a.locked) {
      lockedWay({
        passkey: async () => {
          try { await arrived(await passkeyLogin({ account: a.uid, remember: { remember: true, locked: true } }), name => t('Welcome back, {0}', name)) }
          catch (e) { if (!dismissed(e)) toast(switchError(e)) }
        },
        password: () => openPasswordSignIn(undefined, { name: a.name, remember: { remember: true, locked: true } }),
      })
      return
    }
    setBusy(true)
    try { await arrived(await switchSignedOut(a.uid), switchedTo) }
    catch (e) { toast(switchError(e)); setVersion(v => v + 1) }
    finally { setBusy(false) }
  }
  const remove = () => menuSheet({
    title: t('Remove from this device'),
    subtitle: t('The profile itself stays as it is. Only this browser forgets it.'),
    items: list.map(a => ({ icon: 'xmark', label: a.name, onClick: () => forgetAccount(a.uid).catch(() => {}).finally(() => setVersion(v => v + 1)) })),
  })
  return <>
    <div className="dim small" style={{ marginBottom: 10 }}>{t('On this device')}</div>
    {list.map(a => <div key={a.uid}>
      <Button icon={a.locked ? 'lock' : 'personCircle'} disabled={busy} onClick={() => open(a)}
        title={a.locked ? t('Asks for a sign-in') : undefined}>{a.name}</Button>
      <div style={{ height: 8 }} />
    </div>)}
    <Button variant="ghost" className="dim" onClick={remove}>{t('Remove from this device')}</Button>
    <div className="dim small" style={{ margin: '18px 0 10px' }}>{t('Or sign in another way')}</div>
  </>
}

/* ---------------------------------------------------------------- signed in: Settings ------ */

/* The account sheet, from Settings → Account: the other remembered accounts, adding another,
   and removing one from this browser. `leave` carries what a sign-out needs to ask about
   changes still owed (Settings' backup exports) and where to go after. */
export function openAccounts(list, leave) {
  const me = list.find(a => a.current)
  const others = othersOf(list)
  menuSheet({
    title: t('Switch account'),
    subtitle: me ? null : t('This profile is not remembered on this device. Sign in with “Remember on this device” ticked to switch back to it later.'),
    items: [
      ...(me ? [{ icon: 'personCircle', label: me.name, sub: t('Signed in'), on: true }] : []),
      ...others.map(a => ({ icon: a.locked ? 'lock' : 'personCircle', label: a.name, sub: a.locked ? t('Asks for a sign-in') : null, onClick: () => switchTo(a, leave) })),
      { icon: 'plusCircle', label: t('Add another account'), onClick: () => addAnother(me, leave) },
      ...(list.length ? [{ icon: 'xmark', label: t('Remove from this device'), onClick: () => removeSheet(list, leave) }] : []),
    ],
  })
}

function removeSheet(list, leave) {
  menuSheet({
    title: t('Remove from this device'),
    subtitle: t('The profile itself stays as it is. Only this browser forgets it.'),
    items: list.map(a => ({ icon: 'xmark', label: a.name, sub: a.current ? t('Signed in') : null,
      onClick: () => forgetAccount(a.uid).then(() => { toast(t('{0} removed from this device', a.name)); leave.changed?.() }).catch(() => toast(t('Couldn’t remove it. Try again.'))) })),
  })
}

// To another remembered account. A locked one proves itself before anything here changes, so a
// prompt closed by mistake leaves this account exactly as it was.
async function switchTo(a, leave) {
  const go = proof => leaveServer('switch', {
    exportBackup: leave.exportBackup, exportBackupZip: leave.exportBackupZip,
    opts: { uid: a.uid, proof },
    done: async r => { leave.done?.(r); await arrived(r.user, switchedTo) },
  })
  if (!a.locked) return go(null)
  lockedWay({
    passkey: async () => {
      let proof
      try { proof = await passkeyAssertion({ account: a.uid }) } catch (e) { if (!dismissed(e)) toast(switchError(e)); return }
      await go(proof)
    },
    // A password signs in on the sign-in sheet: this account signs out first, staying remembered.
    password: () => signOutKeeping(leave, () => openPasswordSignIn(undefined, { name: a.name, remember: { remember: true, locked: true } })),
  })
}

function signOutKeeping(leave, after) {
  return leaveServer('signout', {
    exportBackup: leave.exportBackup, exportBackupZip: leave.exportBackupZip,
    opts: { keep: true },
    done: r => { leave.done?.(r); after?.() },
  })
}

function addAnother(me, leave) {
  confirmSheet({
    title: t('Add another account?'),
    message: me
      ? t('You are signed out here first. {0} stays on this device, so you can switch back to it.', me.name)
      : t('You are signed out here first. This profile is not remembered on this device, so switching back to it means signing in.'),
    confirmText: t('Continue'),
    onConfirm: () => signOutKeeping(leave),
  })
}

// What a switch or sign-out from outside Settings needs: the backup exports the "not on your
// server yet" sheet offers, and a word when that sheet kept changes on this device.
const homeLeave = () => ({
  exportBackup, exportBackupZip,
  done: r => { if (r.stashed) toast(t('The changes your server has not seen are kept on this device, and added back when it connects as this account again.')) },
})

/* The header button on Home: the same account sheet as Settings, one tap from the first screen.
   The list is read on the tap, so it is never one switch behind. */
export function SwitchAccountButton() {
  const on = useStore(s => switchOn(s.config) && !!s.user)
  const [busy, setBusy] = useState(false)
  if (!on) return null
  const open = async () => {
    if (busy) return
    setBusy(true)
    try { openAccounts(await rememberedAccounts(), homeLeave()) }
    finally { setBusy(false) }
  }
  return <button className="iconbtn" data-tour="switch-account" onClick={open} aria-label={t('Switch account')} title={t('Switch account')}>
    <Icon name="swap" />
  </button>
}

/* The row in Settings → Account, for a browser signed in on a server that offers switching. */
export function SwitchAccountRow({ leave }) {
  const [version, setVersion] = useState(0)
  const { on, list } = useRemembered(version)
  if (!on) return null
  const others = othersOf(list).length
  return <Row icon="swap" iconTint="var(--indigo)" title={t('Switch account')}
    subtitle={others ? null : t('Add another account to this device')} value={others ? String(others) : null} accessory="chevron"
    onClick={() => openAccounts(list, { ...leave, changed: () => setVersion(v => v + 1) })} />
}
