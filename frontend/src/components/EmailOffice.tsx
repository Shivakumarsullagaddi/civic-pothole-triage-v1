import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCitizen } from '../lib/citizen'
import { day, dueText, severityLabel, statusLabel } from '../lib/format'
import { official, t } from '../lib/i18n'
import { useMedia } from '../lib/useMedia'
import { Icon } from './ui'

/** What the draft needs about the pothole (both the map sheet and the record page have this). */
export type EmailIssue = {
  id: string; status: string; severity?: string | null; report_count: number; opened_at: string
  due_at?: string | null; overdue?: boolean; escalation_level: number; lat: number; lng: number
  ward_no?: number | null; ward_name?: string | null; corporation?: string | null; authority_name?: string | null
}
type Office = { office: string | null; email: string | null; email_is_demo: boolean }

/** Potholes an e-mail makes sense for: confirmed and still open. */
export const canEmail = (status: string) => ['open', 'acknowledged', 'escalated', 'reopened', 'claimed_fixed'].includes(status)

function draft(issue: EmailIssue, office: Office | null, sha: string | null) {
  const origin = window.location.origin
  const where = issue.ward_name ? `${t('Ward {n}', { n: issue.ward_no ?? '' })} ${official(issue.ward_name)}` : t('Bengaluru')
  const due = issue.overdue ? t('overdue') : issue.due_at ? t('due {date}', { date: day(issue.due_at) }) : t('no deadline yet')
  const subject = t('Pothole complaint: {where} · {severity} · {due}', {
    where, severity: issue.severity ? severityLabel(issue.severity) : t('Not scored'), due })
  const lines = [
    ...(office?.email_is_demo ? [t('[DEMO ADDRESS: test inbox for this demo, not an official GBA office]'), ''] : []),
    t('Dear {office},', { office: office?.office ?? issue.authority_name ?? t('Ward office') }),
    '',
    t('Citizens have recorded a pothole in {where}{corp}.', { where, corp: issue.corporation ? `, ${t('{corp} City Corporation', { corp: issue.corporation })}` : '' }),
    `- ${t('Status')}: ${statusLabel(issue.status)} · ${issue.report_count === 1 ? t('1 report') : t('{n} reports', { n: issue.report_count })}`,
    `- ${t('First reported')}: ${day(issue.opened_at)} · ${t('Deadline')}: ${dueText(issue.due_at)}`,
    `- ${t('Location')}: ${issue.lat.toFixed(5)}, ${issue.lng.toFixed(5)} · ${origin}/map?focus=${issue.id}`,
    ...(sha ? ['', `${t('Sealed evidence record')} (SHA-256): ${sha.slice(0, 16)}…`, `${t('Verify it yourself')}: ${origin}/api/v1/records/${sha}/verify`] : []),
    '',
    `${t('For ward staff (sign in to acknowledge or mark fixed)')}:`,
    `${origin}/staff?open=pothole:${issue.id}`,
    '',
    `${t('Public record')}: ${origin}/issue/${issue.id}`,
    '',
    t('Please inspect and repair it. Thank you.'),
  ]
  return { subject, body: lines.join('\n') }
}

export function EmailOfficeSheet({ issue, sha, onClose }: { issue: EmailIssue; sha: string | null; onClose: () => void }) {
  const { user } = useCitizen()
  const phone = useMedia('(max-width: 899px)')
  const [office, setOffice] = useState<Office | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    fetch(`/api/issues/${issue.id}/office`).then((r) => (r.ok ? r.json() : null)).then(setOffice).catch(() => setOffice(null))
  }, [issue.id])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const initial = useMemo(() => draft(issue, office, sha), [issue, office, sha])
  const [body, setBody] = useState(initial.body)
  useEffect(() => setBody(initial.body), [initial.body])

  const [typed, setTyped] = useState('')
  const to = office?.email ?? typed.trim()
  const mailto = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(initial.subject)}&body=${encodeURIComponent(body)}`
  const gmail = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(initial.subject)}&body=${encodeURIComponent(body)}`
    + (user?.email ? `&authuser=${encodeURIComponent(user.email)}` : '')
  const primary = phone ? { href: mailto, label: t('Open in my mail app'), icon: 'mail' } : { href: gmail, label: t('Open in Gmail'), icon: 'send' }
  const secondary = phone ? { href: gmail, label: t('Gmail on the web'), icon: 'send' } : { href: mailto, label: t('Default mail app'), icon: 'mail' }

  return createPortal(
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="email-sheet" role="dialog" aria-label={t('Email the ward office')}>
        <div className="spread">
          <strong className="row"><Icon name="mail" /> {t('Email the ward office')}</strong>
          <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><Icon name="close" /></button>
        </div>
        <div className="email-fields">
          <div><span>{t('To')}</span>
            {office?.email ? <strong className="email-to">{office.email}</strong> : (
              <input type="email" className="email-to-input" value={typed} onChange={(e) => setTyped(e.target.value)}
                     placeholder={t('Office e-mail (not published yet)')} aria-label={t('To')} />
            )}
            {office?.email_is_demo && <span className="pill pill-demo" title={t('Test inbox for this demo, not an official GBA office')}>{t('DEMO ADDRESS')}</span>}
          </div>
          <div><span>{t('From')}</span><span className="small">{user?.email ?? t('your own e-mail account')}</span></div>
          <div><span>{t('Subject')}</span><span className="small">{initial.subject}</span></div>
        </div>
        <textarea className="email-body" value={body} onChange={(e) => setBody(e.target.value)} rows={10} aria-label={t('Message')} />
        <p className="tiny muted"><Icon name="info" size={14} /> {t('It is sent from your own e-mail, so the office sees your address and can reply. We never send it for you.')}</p>
        <div className="email-actions">
          <a className="btn btn-primary" href={primary.href} target="_blank" rel="noreferrer"><Icon name={primary.icon} size={18} />{primary.label}</a>
          <a className="btn" href={secondary.href} target="_blank" rel="noreferrer"><Icon name={secondary.icon} size={18} />{secondary.label}</a>
          <button onClick={async () => {
            await navigator.clipboard?.writeText(`${to ? `To: ${to}\n` : ''}Subject: ${initial.subject}\n\n${body}`).catch(() => undefined)
            setCopied(true)
          }}><Icon name={copied ? 'check' : 'content_copy'} size={18} />{copied ? t('Copied') : t('Copy draft')}</button>
        </div>
      </div>
    </>,
    document.body,
  )
}
