// The two backup exports: from Settings → Data, and from the sheet that asks before a sign-out or
// an account switch (ServerSync.jsx leaveServer), wherever that sheet was opened from. Both read
// the store at the moment of the tap, so the copy exported is the one that has not reached the
// server.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, tn } from '../lib/i18n.js'
import { todayISO } from '../lib/format.ts'
import { MOBILE, shareExport, shareExportBlob } from '../lib/mobile.js'
import { fetchToStore } from '../lib/media-sync.js'

const toast = (m: string): void => useUI.getState().toast(m)

export async function exportBackup(): Promise<void> {
  const json = JSON.stringify(useStore.getState().S, null, 2)
  const name = 'opengym-backup-' + todayISO() + '.json'
  // WKWebView can't download blob URLs — the native build hands the file to the share sheet.
  if (MOBILE) {
    try { await shareExport(json, name); toast(t('Backup exported')) } catch (e) { /* share sheet dismissed */ }
    return
  }
  const blob = new Blob([json], { type: 'application/json' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
  toast(t('Backup exported'))
}

// "Export with photos & videos": the same JSON plus every file the state refers to, in a zip
// (lib/backup-media.js). Signed in, a file this device never downloaded is fetched for it; one
// nobody has is left out and counted.
export async function exportBackupZip(): Promise<void> {
  const { exportBackupZip: build } = await import('../lib/backup-media.js')
  const st = useStore.getState()
  const signedIn = !!(st.user && st.config?.media)
  let out
  try { out = await build(st.S, { fetchOne: signedIn ? fetchToStore : null }) }
  catch { toast(t('Something went wrong')); return }
  const name = 'opengym-backup-' + todayISO() + '.zip'
  if (out.missing) toast(tn('{0} file could not be included', '{0} files could not be included', out.missing))
  if (MOBILE) {
    try { await shareExportBlob(out.blob, name); if (!out.missing) toast(t('Backup exported')) } catch (e) { /* share sheet dismissed */ }
    return
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(out.blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  if (!out.missing) toast(t('Backup exported'))
}
