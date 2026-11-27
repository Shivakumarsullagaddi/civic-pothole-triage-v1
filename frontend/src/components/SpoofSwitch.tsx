import { useCallback, useEffect, useState } from 'react'
import { admin, api, type SwitchState } from '../api/client'
import { useLive } from '../lib/live'
import { useAsk } from './Ask'
import { Icon } from './ui'

// Every switch on screen (sidebar, System page, citizen notice) refreshes together after a flip.
const reloaders = new Set<() => void>()
export function refreshAntispoof(): void {
  reloaders.forEach((r) => r())
}

/** Current anti-spoofing state, refreshed live when an admin flips it (here or elsewhere). */
export function useAntispoof(): [SwitchState | null, () => void] {
  const [state, setState] = useState<SwitchState | null>(null)
  const load = useCallback(() => {
    api.antispoof().then(setState).catch(() => setState(null))
  }, [])
  useEffect(() => {
    load()
    reloaders.add(load)
    return () => {
      reloaders.delete(load)
    }
  }, [load])
  useLive(load)
  return [state, refreshAntispoof]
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
  const [dialog, ask] = useAsk()
  if (!state) return null
  const on = state.enabled

  async function flip() {
    const reason = await ask({
      title: `Turn ${on ? 'off' : 'on'} the fake-photo check?`,
      message: 'It catches photos of a phone, laptop or TV screen. The change is logged with your reason, '
        + 'changes the rules version, and is shown on the public ledger.',
      input: 'text', label: 'Reason', minLength: 5, icon: on ? 'gpp_bad' : 'verified_user', danger: on,
      picks: on ? ['False alarms on real reports', 'Checking a model update'] : ['Back to normal operation', 'Check fixed and tested'],
      confirm: on ? 'Turn off' : 'Turn on',
    })
    if (reason === null) return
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
    <>
    {dialog}
    <button
      type="button"
      className={`spoof-switch ${on ? 'on' : 'off'}`}
      role="switch"
      aria-checked={on}
      aria-label={`Fake-photo check: ${on ? 'on' : 'off'}`}
      disabled={!canChange || busy}
      title={canChange ? `${title}. Click to turn ${on ? 'off' : 'on'}.` : `${title}. Only admins can change this.`}
      onClick={canChange ? flip : undefined}
    >
      <Icon name={on ? 'verified_user' : 'gpp_bad'} fill />
      <span>{label}</span>
      {canChange && <span className="spoof-knob" aria-hidden="true"><span /></span>}
    </button>
    </>
  )
}
