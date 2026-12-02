// "Remember on this device" under a sign-in (ACCOUNT_SWITCH, components/AccountSwitch.jsx). Its
// own file: the password sheet (PasswordAuth.jsx) shows it, and AccountSwitch.jsx imports that.
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { switchOn } from '../lib/account-switch.js'
import { Check } from './ui.jsx'

/* "Remember on this device", under a sign-in. `value` is { remember, locked }, what
   lib/api.js rememberBody sends. Nothing shows where the server does not offer switching. */
export default function RememberChoice({ value, onChange }) {
  const config = useStore(s => s.config)
  if (!switchOn(config)) return null
  const row = { display: 'flex', alignItems: 'flex-start', gap: 10, textAlign: 'start', cursor: 'pointer' }
  return <div style={{ margin: '4px 0 14px', display: 'grid', gap: 10 }}>
    <label style={row}>
      <Check checked={!!value.remember} onChange={v => onChange({ remember: v, locked: v ? !!value.locked : false })} label={t('Remember on this device')} />
      <span><span style={{ fontWeight: 600 }}>{t('Remember on this device')}</span><br />
        <span className="dim small">{t('Anyone using this browser can then switch to your profile without signing in.')}</span></span>
    </label>
    {value.remember && <label style={row}>
      <Check checked={!!value.locked} onChange={v => onChange({ ...value, locked: v })} label={t('Ask me to sign in when switching to me')} />
      <span className="small">{t('Ask me to sign in when switching to me')}</span>
    </label>}
  </div>
}
