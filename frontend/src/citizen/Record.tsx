import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, type IssueDetail, type IssueMRV } from '../api/client'
import { DeadlineBar, Hash, Icon, MrvChain, SeverityBadge, StatePill, StatusPill, Timeline, type MrvState } from '../components/ui'
import { ago, day, pct, when, wardLabel } from '../lib/format'
import { t, tk } from '../lib/i18n'
import { useLive } from '../lib/live'

const STAGES = [tk('Reported'), tk('Acknowledged'), tk('Marked fixed'), tk('Verified')]
function stageOf(status: string): number {
  return status === 'verified_fixed' ? 3 : status === 'claimed_fixed' ? 2 : status === 'acknowledged' ? 1 : 0
}

function complaintEmail(issue: IssueDetail): string {
  const where = issue.ward_name ? `Ward ${issue.ward_no} ${issue.ward_name}, ${issue.corporation} City Corporation` : 'Bengaluru'
  const body = [
    'Dear Sir/Madam,', '',
    `A pothole has been reported at ${issue.lat.toFixed(6)}, ${issue.lng.toFixed(6)} (${where}).`,
    `Severity estimate: ${issue.severity ?? 'not scored'}. Independent reports: ${issue.report_count}.`,
    `Public record: ${window.location.href}`,
    `Responsible office (from GBA ward boundaries): ${issue.authority_name ?? 'unknown'}.`, '',
    'Please inspect and repair it.', '', 'Thank you.',
  ].join('\n')
  // No recipient is filled in: office emails are added only when officially published.
  return `mailto:?subject=${encodeURIComponent(`Pothole complaint: ${where}`)}&body=${encodeURIComponent(body)}`
}

export default function RecordScreen() {
  const { id = '' } = useParams()
  const [issue, setIssue] = useState<IssueDetail | null>(null)
  const [chain, setChain] = useState<IssueMRV | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [allMeasures, setAllMeasures] = useState(false)

  const load = useCallback(() => {
    Promise.all([api.issue(id), api.issueMrv(id)])
      .then(([i, c]) => { setIssue(i); setChain(c); setError(null) })
      .catch((e: Error) => setError(e.message))
  }, [id])
  useEffect(load, [load])
  useLive(load)

  if (error && !issue) return <main className="c-main"><div className="card callout bad"><h3>{t('Could not load this pothole')}</h3><p className="small">{error}</p></div></main>
  if (!issue || !chain) return <main className="c-main"><div className="skeleton" style={{ height: 360 }} /></main>

  const stage = stageOf(issue.status)
  const v = chain.verify
  const lastCheck = v.checks[v.checks.length - 1]
  const measure: [MrvState, string] = [chain.measure.length ? 'done' : 'todo', chain.measure.length === 1 ? t('1 report measured') : t('{n} reports measured', { n: chain.measure.length })]
  const report: [MrvState, string] = issue.status === 'unverified' ? ['active', t('Waiting for a second report')]
    : issue.status === 'dismissed' ? ['bad', t('Dismissed by the office')] : ['done', issue.overdue ? t('Routed · deadline missed') : t('Routed with a deadline')]
  const verify: [MrvState, string] = issue.status === 'verified_fixed' ? ['done', t('Repair confirmed by a citizen photo')]
    : issue.status === 'reopened' ? ['bad', t('Fix claimed, pothole still there')]
      : issue.status === 'claimed_fixed' ? ['active', t('Fix claimed: waiting for a photo')] : ['todo', t('Not repaired yet')]

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: 'Pothole MRV record', url: window.location.href })
      else {
        await navigator.clipboard.writeText(window.location.href)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    } catch {
      /* cancelled */
    }
  }

  return (
    <main className="c-main">
      <header className="record-hero">
        <div className="row">
          <StatusPill status={issue.status} />
          <SeverityBadge severity={issue.severity} />
          {issue.overdue && <span className="pill pill-bad"><Icon name="timer_off" />{t('Overdue')}</span>}
        </div>
        <h1>{t('Pothole in {place}', { place: wardLabel(issue) })}</h1>
        <p className="small muted">
          {issue.corporation ? `${t('{corp} City Corporation', { corp: issue.corporation })} · ` : ''}{t('first reported {when}', { when: ago(issue.opened_at) })} · {issue.report_count === 1 ? t('1 report') : t('{n} reports', { n: issue.report_count })}
        </p>
      </header>

      <section className="card">
        <ol className="tracker" aria-label={t('Repair progress')}>
          {STAGES.map((s, i) => (
            <li key={s} className={i < stage || (i === 3 && stage === 3) ? 'done' : i === stage ? 'current' : ''}>
              <span className="tracker-dot">{i < stage || (i === 3 && stage === 3) ? <Icon name="check" size={18} /> : i + 1}</span>
              <span>{t(s)}</span>
            </li>
          ))}
        </ol>
      </section>

      <MrvChain measure={measure} report={report} verify={verify} />

      <section className="card mrv-section">
        <div className="mrv-section-head">
          <span className="mrv-badge m"><Icon name="straighten" /></span>
          <div><h3 style={{ margin: 0 }}>{t('Measure')}</h3><div className="small muted">{t('What was detected, by which model, from which photos')}</div></div>
        </div>
        {(allMeasures ? [...chain.measure].reverse() : [...chain.measure].reverse().slice(0, 2)).map((m) => (
          <div key={m.report_ref} className="measure-item">
            <div className="spread">
              <StatePill state={m.state} />
              <span className="tiny faint">{when(m.received_at)}</span>
            </div>
            <div className="kv">
              <div><span>{t('Confidence')}</span><strong>{pct(m.burst_score)}</strong></div>
              <div><span>{t('Photo trust')}</span><strong>{pct(m.trust_score)}</strong></div>
              <div><span>{t('Severity')}</span><SeverityBadge severity={m.severity} /></div>
              <div><span>{t('Capture')}</span><span>{m.capture_source === 'camera' ? t('Live camera · {n} frames', { n: m.frames }) : t('Gallery upload')}</span></div>
              <div><span>{t('Model')}</span><span className="small">{m.model_file ?? '—'}</span></div>
              <div><span>{t('Rules')}</span><span className="small">{m.rules_version ?? t('not versioned yet')}</span></div>
            </div>
            <div className="spread tiny">
              <span className="faint">{t('Evidence record')} {m.record_intact ? t('✓ intact') : t('⚠ check failed')}{m.backfilled ? ` · ${t('created after the fact')}` : ''}</span>
              <Hash value={m.record_sha256} />
            </div>
            {m.amendments.length > 0 && (
              <div className="tiny faint">{t('Amended')}: {m.amendments.map((a) => `${String(a.kind).replace(/_/g, ' ')} (${day(String(a.at))})`).join(', ')}</div>
            )}
          </div>
        ))}
        {chain.measure.length > 2 && (
          <button className="btn-ghost btn-sm" onClick={() => setAllMeasures((v) => !v)}>
            <Icon name={allMeasures ? 'expand_less' : 'expand_more'} size={18} />
            {allMeasures ? t('Show fewer') : t('Show all {n} evidence records', { n: chain.measure.length })}
          </button>
        )}
      </section>

      <section className="card mrv-section">
        <div className="mrv-section-head">
          <span className="mrv-badge r"><Icon name="campaign" /></span>
          <div><h3 style={{ margin: 0 }}>{t('Report')}</h3><div className="small muted">{t('Who is responsible, and by when')}</div></div>
        </div>
        <div className="facts">
          <div><span>{t('Responsible office')}</span><strong className="small">{chain.report.authority_name ?? t('None assigned')}</strong></div>
          <div><span>{t('Deadline ({n} days for this severity)', { n: chain.report.sla_days })}</span><DeadlineBar opened={issue.opened_at} due={issue.due_at} overdue={issue.overdue} status={issue.status} /></div>
          <div><span>{t('Escalation')}</span><strong className="small">{chain.report.escalation_level === 0 ? t('Ward office') : t('Level {n}', { n: chain.report.escalation_level })}</strong></div>
          <div><span>{t('Ward boundaries')}</span><span className="tiny mono">{chain.report.ward_data_version}</span></div>
        </div>
        {chain.report.escalations.length > 0 && (
          <ul className="reasons small">{chain.report.escalations.map((e, i) => <li key={i}>{day(e.at)}: {e.note}</li>)}</ul>
        )}
      </section>

      <section className="card mrv-section">
        <div className="mrv-section-head">
          <span className="mrv-badge v"><Icon name="verified_user" /></span>
          <div><h3 style={{ margin: 0 }}>{t('Verify')}</h3><div className="small muted">{t('A repair counts only when a new citizen photo shows the pothole is gone')}</div></div>
        </div>
        {v.claimed_fixed.length === 0 && v.checks.length === 0 && <p className="small muted">{t('The office has not marked it fixed yet.')}</p>}
        {v.claimed_fixed.length > 0 && <p className="small">{t('Office marked it fixed on {date}.', { date: day(v.claimed_fixed[v.claimed_fixed.length - 1].at) })}</p>}
        {lastCheck && (
          <div className={`card callout ${lastCheck.outcome === 'verified_fixed' ? 'good' : lastCheck.outcome === 'reopened' ? 'bad' : 'warn'}`}>
            <strong className="small">{t('Photo check {date}', { date: day(lastCheck.at) })}: {t(({ verified_fixed: 'Verified fixed', reopened: 'Reopened', inconclusive: tk('Inconclusive') } as Record<string, string>)[lastCheck.outcome] ?? lastCheck.outcome)}</strong>
            {lastCheck.detail && <p className="small muted">{lastCheck.detail}</p>}
          </div>
        )}
        {v.reopened_count > 0 && <p className="small bad">{v.reopened_count === 1 ? t('Falsely closed once.') : t('Falsely closed {n} times.', { n: v.reopened_count })}</p>}
        {issue.status === 'claimed_fixed' && (
          <Link className="btn btn-teal" to="/report"><Icon name="add_a_photo" size={18} /> {t('Passing by? Take a photo to verify')}</Link>
        )}
      </section>

      <div className="row" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <Link className="btn" to={`/map?focus=${issue.id}`}><Icon name="map" size={18} /> {t('Map')}</Link>
        <a className="btn" href={complaintEmail(issue)}><Icon name="mail" size={18} /> {t('Email')}</a>
        <button onClick={share}><Icon name={copied ? 'check' : 'share'} size={18} /> {copied ? t('Copied') : t('Share')}</button>
      </div>

      <section className="card">
        <h3>{t('History')}</h3>
        <Timeline events={issue.events} />
      </section>
      <p className="tiny faint">{t('Photos are shared only with the responsible office, never published. Staff names are not shown.')}</p>
    </main>
  )
}
