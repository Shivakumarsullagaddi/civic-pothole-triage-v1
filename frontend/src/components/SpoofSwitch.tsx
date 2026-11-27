import { useCallback, useEffect, useState } from 'react'
import { admin, api, type SwitchState } from '../api/client'
import { useLive } from '../lib/live'
import { Icon } from './ui'

/** Current anti-spoofing state, refreshed live when an admin flips it. */
export function useAntispoof(): [SwitchState | null, () => void] {
  const [state, setState] = useState<SwitchState | null>(null)
  const load = useCallback(() => {
    api.antispoof().then(setState).catch(() => setState(null))
  }, [])
  useEffect(load, [load])
  useLive(load)
  return [state, load]
}

/**
 * Shield toggle for the fake-photo (spoof) check. Admins can switch it with a reason; everyone
 * else sees the state only. Every change is logged and changes the rules version.
 */
export function SpoofSwitch({ canChange, notify, compact = false }: {
  canChange: boolean
  notify?: (msg: string, tone?: 'good' | 'bad') => void
  compact?: boolean
}) {
  const [state, reload] = useAntispoof()
  const [busy, setBusy] = useState(false)
  if (!state) return null
  const on = state.enabled

  async function flip() {
    const reason = window.prompt(
      `${on ? 'Turn OFF' : 'Turn ON'} the fake-photo check (photos of a phone, laptop or TV screen)?\n\n`
      + 'This is logged, changes the rules version, and is shown on the public ledger.\n\nReason (required):',
    )
    if (reason === null) return
    if (reason.trim().length < 5) return notify?.('A reason of at least 5 characters is required', 'bad')
    setBusy(true)
    try {
      await admin.setAntispoof(!on, reason.trim())
      notify?.(`Fake-photo check is now ${on ? 'OFF' : 'ON'}`)
      reload()
    } catch (e) {
      notify?.(e instanceof Error ? e.message : 'Could not change the setting', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const label = compact ? (on ? 'Spoof check on' : 'Spoof check off') : `Fake-photo check: ${on ? 'ON' : 'OFF'}`
  const title = on
    ? 'Photos of a phone, laptop or TV screen are caught (screen detector + moiré check)'
    : 'Fake-photo check is OFF: photos of screens are not checked'
  return (
    <button
      type="button"
      className={`spoof-switch ${on ? 'on' : 'off'}`}
      role="switch"
      aria-checked={on}
      disabled={!canChange || busy}
      title={canChange ? `${title}. Click to turn ${on ? 'off' : 'on'}.` : `${title}. Only admins can change this.`}
      onClick={canChange ? flip : undefined}
    >
      <Icon name={on ? 'verified_user' : 'gpp_bad'} fill />
      <span>{label}</span>
      {canChange && <span className="spoof-knob" aria-hidden="true"><span /></span>}
    </button>
  )
}
