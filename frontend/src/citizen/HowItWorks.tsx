import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Versions } from '../api/client'
import { Hash, Icon } from '../components/ui'
import { pct, severityLabel } from '../lib/format'
import { t, tk } from '../lib/i18n'

const PRINCIPLES: [string, string, string][] = [
  ['rule', tk('Deterministic'), tk('Decisions come from a fixed model and fixed rules on a CPU, with no randomness. The same photos always get the same decision, and staff can replay any report to prove it.')],
  ['person_check', tk('A person decides the unclear cases'), tk('The AI only decides clear cases. Unsure photos wait for a second citizen or a staff member, and anyone can appeal an AI decision.')],
  ['visibility', tk('Explained'), tk('Every report shows the boxes the model drew, its confidence, and the plain-language reasons from the photo checks.')],
  ['balance', tk('Watched for fairness'), tk('Open, overdue and repaired potholes are published per city corporation, so no area can be quietly left behind.')],
  ['lock', tk('Private'), tk('Photos go only to the responsible office. The public sees statuses, deadlines and evidence hashes, never photos or device ids.')],
  ['history', tk('Accountable'), tk('Each decision is sealed in an evidence record. Later changes (appeals, confirmations) are added on top, chained to the previous record.')],
]

export default function HowItWorks() {
  const [v, setV] = useState<Versions | null>(null)
  const [card, setCard] = useState<Record<string, number>>({})
  useEffect(() => {
    api.versions().then(setV).catch(() => setV(null))
    fetch('/api/v1/model').then((r) => (r.ok ? r.json() : null)).then((m) => m?.card && setCard(m.card)).catch(() => {})
  }, [])
  const p1 = (k: string, fallback: string) => (typeof card[k] === 'number' ? `${Math.round(card[k] * 1000) / 10}%` : fallback)
  const rules = (v?.rules ?? {}) as Record<string, unknown>
  const sla = (rules.sla_days ?? {}) as Record<string, number>

  return (
    <main className="c-main wide">
      <div className="c-page-head">
        <h1>{t('How the AI works')}</h1>
        <p className="muted small">{t('A plain model card: what decides, how well it works, and where it can be wrong.')}</p>
      </div>

      <section className="card stack">
        <h3>{t('The model')}</h3>
        <p className="small">
          {t('A YOLO11s object detector, trained on Kaggle on public pothole photos plus road photos without potholes (lane markings, manholes) so it also learns what is not a pothole. It runs on an ordinary CPU on the server; no photo is sent to any outside AI service.')}
        </p>
        <div className="numbers">
          <div className="tile"><div className="tile-value">{p1('closeup_potholes_confirmed', '71%')}</div><div className="tile-label">{t('of held-out close-up pothole photos confirmed')}</div></div>
          <div className="tile"><div className="tile-value">{p1('pothole_free_closeups_wrongly_confirmed', '6 / 103')}</div><div className="tile-label">{t('pothole-free close-ups wrongly confirmed')}</div></div>
          <div className="tile"><div className="tile-value">{p1('lane_markings_and_manholes_wrongly_flagged', '1.8%')}</div><div className="tile-label">{t('of lane-marking and manhole photos wrongly flagged')}</div></div>
          <div className="tile"><div className="tile-value">{p1('dashcam_potholes_confirmed_india', '39%')}</div><div className="tile-label">{t('dashcam potholes confirmed (India): why unsure photos wait for a second report')}</div></div>
          <div className="tile"><div className="tile-value">3</div><div className="tile-label">{t('frames per photo; the median decides')}</div></div>
        </div>
        <p className="tiny faint">{t('Measured on held-out test photos at the confirm level below. Photos the model is unsure about are held for a second report, not rejected.')}</p>
        <div className="versions">
          <div><span>{t('Model file')}</span><span className="small">{String(v?.model?.file ?? '…')}</span></div>
          <div><span>{t('Model SHA-256')}</span><Hash value={v?.model?.sha256 as string | undefined} /></div>
          <div><span>{t('Rules version')}</span><span className="mono small">{v?.rules_version ?? '…'}</span></div>
        </div>
      </section>

      <section className="card stack">
        <h3>{t('The rules')}</h3>
        <div className="facts">
          <div><span>{t('Box drawn from')}</span><strong>{t('{p} confidence', { p: pct(rules.detector_conf as number) })}</strong></div>
          <div><span>{t('Pothole confirmed at')}</span><strong>{t('{p} (median of the frames)', { p: pct(rules.accept_conf as number) })}</strong></div>
          <div><span>{t('Between the two')}</span><strong>{t('Held for a second report')}</strong></div>
          <div><span>{t('Photo trust needed')}</span><strong>{t('{a} accept · {h} hold', { a: pct(rules.trust_accept_at as number), h: pct(rules.trust_review_at as number) })}</strong></div>
          <div><span>{t('Same pothole if within')}</span><strong>{t('{r} m', { r: (rules.merge_radius_m as number[] | undefined)?.join('–') ?? '15–30' })}</strong></div>
          <div><span>{t('Deadline by severity')}</span><strong>{['critical', 'high', 'medium', 'low'].map((k) => `${severityLabel(k)} ${t('{n} days', { n: sla[k] ?? '?' })}`).join(' · ')}</strong></div>
        </div>
      </section>

      <section className="card stack">
        <h3>{t('Where it can be wrong')}</h3>
        <ul className="reasons small">
          <li>{t('Night, rain, glare and deep shadow make potholes harder to see. Unsure cases are held, not rejected.')}</li>
          <li>{t('Road markings, patches and manhole covers can look like potholes. That is why one unsure photo never opens a case on its own.')}</li>
          <li>{t('Severity is estimated from the size of the box in the photo, not measured depth.')}</li>
          <li>{t('Phone GPS can be off by tens of metres. Reports close together are merged, and the accuracy is shown.')}</li>
          <li>{t('Fake-report checks reduce abuse; they cannot remove it.')}</li>
        </ul>
      </section>

      <section className="card principles">
        <h3>{t('Responsible AI, built in')}</h3>
        {PRINCIPLES.map(([icon, title, text]) => (
          <div key={title} className="principle">
            <Icon name={icon} />
            <div><strong>{t(title)}</strong><p>{t(text)}</p></div>
          </div>
        ))}
      </section>

      <Link to="/ledger" className="btn btn-tonal"><Icon name="verified_user" size={18} /> {t('See the public MRV ledger')}</Link>
    </main>
  )
}
