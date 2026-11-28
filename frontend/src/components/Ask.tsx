import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './ui'

export type AskOptions = {
  title: string
  message?: string
  /** 'none' = a plain confirm; otherwise the person types a value (a reason, a password). */
  input?: 'text' | 'password' | 'none'
  label?: string
  placeholder?: string
  minLength?: number
  picks?: string[] // quick reasons that fill the field
  initial?: string // text already typed elsewhere (kept, not lost)
  confirm: string
  danger?: boolean
  icon?: string
}

/**
 * A styled in-page dialog instead of window.prompt / window.confirm.
 * const [dialog, ask] = useAsk(); ... const reason = await ask({...}); ... return <>{dialog}</>
 * Resolves to the typed text ('' for a plain confirm), or null when cancelled.
 */
export function useAsk(): [ReactNode, (o: AskOptions) => Promise<string | null>] {
  const [opts, setOpts] = useState<AskOptions | null>(null)
  const [value, setValue] = useState('')
  const resolver = useRef<((v: string | null) => void) | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const ask = useCallback((o: AskOptions) => {
    setValue(o.initial ?? '')
    setOpts(o)
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve
    })
  }, [])

  const close = useCallback((result: string | null) => {
    resolver.current?.(result)
    resolver.current = null
    setOpts(null)
  }, [])

  useEffect(() => {
    if (!opts) return
    const t = setTimeout(() => inputRef.current?.focus(), 30)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(null)
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', onKey)
    }
  }, [opts, close])

  if (!opts) return [null, ask]
  const needs = opts.input && opts.input !== 'none'
  const ok = !needs || value.trim().length >= (opts.minLength ?? 1)

  // Rendered at <body> level: a dialog opened from the sticky sidebar must cover the whole page.
  const dialog = createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={opts.title}
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) close(needs ? value.trim() : '')
        }}
      >
        <div className="modal-head">
          <span className={`modal-icon${opts.danger ? ' danger' : ''}`}><Icon name={opts.icon ?? (opts.danger ? 'warning' : 'help')} fill /></span>
          <h3>{opts.title}</h3>
        </div>
        {opts.message && <p className="small muted">{opts.message}</p>}
        {opts.picks && opts.picks.length > 0 && (
          <div className="row">
            {opts.picks.map((p) => (
              <button key={p} type="button" className={`btn-sm ${value === p ? 'btn-tonal' : ''}`} onClick={() => setValue(p)}>{p}</button>
            ))}
          </div>
        )}
        {needs && (
          <label className="field">
            {opts.label && <span>{opts.label}</span>}
            <input ref={inputRef} type={opts.input} value={value} onChange={(e) => setValue(e.target.value)}
                   placeholder={opts.placeholder} autoComplete={opts.input === 'password' ? 'new-password' : 'off'} />
            {opts.minLength && <span className="tiny faint">At least {opts.minLength} characters</span>}
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={() => close(null)}>Cancel</button>
          <button type="submit" className={opts.danger ? 'btn-danger' : 'btn-primary'} disabled={!ok}>{opts.confirm}</button>
        </div>
      </form>
    </div>,
    document.body,
  )
  return [dialog, ask]
}
