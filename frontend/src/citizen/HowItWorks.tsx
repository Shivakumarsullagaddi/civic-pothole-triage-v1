import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Versions } from '../api/client'
import { Hash, Icon } from '../components/ui'
import { pct } from '../lib/format'

const PRINCIPLES: [string, string, string][] = [
  ['rule', 'Deterministic', 'Decisions come from a fixed model and fixed rules on a CPU, with no randomness. The same photos always get the same decision, and staff can replay any report to prove it.'],
  ['person_check', 'A person decides the unclear cases', 'The AI only decides clear cases. Unsure photos wait for a second citizen or a staff member, and anyone can appeal an AI decision.'],
  ['visibility', 'Explained', 'Every report shows the boxes the model drew, its confidence, and the plain-language reasons from the photo checks.'],
  ['balance', 'Watched for fairness', 'Open, overdue and repaired potholes are published per city corporation, so no area can be quietly left behind.'],
  ['lock', 'Private', 'Photos go only to the responsible office. The public sees statuses, deadlines and evidence hashes, never photos or device ids.'],
  ['history', 'Accountable', 'Each decision is sealed in an evidence record. Later changes (appeals, confirmations) are added on top, chained to the previous record.'],
]

export default function HowItWorks() {
  const [v, setV] = useState<Versions | null>(null)
  useEffect(() => {
    api.versions().then(setV).catch(() => setV(null))
  }, [])
  const rules = (v?.rules ?? {}) as Record<string, unknown>
  const sla = (rules.sla_days ?? {}) as Record<string, number>

  return (
    <main className="c-main wide">
      <div className="c-page-head">
        <h1>How the AI works</h1>
        <p className="muted small">A plain model card: what decides, how well it works, and where it can be wrong.</p>
      </div>

      <section className="card stack">
        <h3>The model</h3>
        <p className="small">
          A YOLO11s object detector, trained on Kaggle on public pothole photos plus road photos without potholes
          (lane markings, manholes) so it learns what is <em>not</em> a pothole. It runs on an ordinary CPU on the server;
          no photo is sent to any outside AI service.
        </p>
        <div className="numbers">
          <div className="tile"><div className="tile-value">71%</div><div className="tile-label">of held-out close-up pothole photos confirmed</div></div>
          <div className="tile"><div className="tile-value">6 / 103</div><div className="tile-label">pothole-free close-ups wrongly confirmed</div></div>
          <div className="tile"><div className="tile-value">1.8%</div><div className="tile-label">of lane-marking and manhole photos wrongly flagged</div></div>
          <div className="tile"><div className="tile-value">3</div><div className="tile-label">frames per photo; the median decides</div></div>
        </div>
        <p className="tiny faint">Measured on held-out test photos at the confirm level below. Photos the model is unsure about are held for a second report, not rejected.</p>
        <div className="versions">
          <div><span>Model file</span><span className="small">{String(v?.model?.file ?? '…')}</span></div>
          <div><span>Model SHA-256</span><Hash value={v?.model?.sha256 as string | undefined} /></div>
          <div><span>Rules version</span><span className="mono small">{v?.rules_version ?? '…'}</span></div>
        </div>
      </section>

      <section className="card stack">
        <h3>The rules</h3>
        <div className="facts">
          <div><span>Box drawn from</span><strong>{pct(rules.detector_conf as number)} confidence</strong></div>
          <div><span>Pothole confirmed at</span><strong>{pct(rules.accept_conf as number)} (median of the frames)</strong></div>
          <div><span>Between the two</span><strong>Held for a second report</strong></div>
          <div><span>Photo trust needed</span><strong>{pct(rules.trust_accept_at as number)} accept · {pct(rules.trust_review_at as number)} hold</strong></div>
          <div><span>Same pothole if within</span><strong>{(rules.merge_radius_m as number[] | undefined)?.join('–') ?? '15–30'} m</strong></div>
          <div><span>Deadline by severity</span><strong>{['critical', 'high', 'medium', 'low'].map((k) => `${k} ${sla[k] ?? '?'} d`).join(' · ')}</strong></div>
        </div>
      </section>

      <section className="card stack">
        <h3>Where it can be wrong</h3>
        <ul className="reasons small">
          <li>Night, rain, glare and deep shadow make potholes harder to see. Unsure cases are held, not rejected.</li>
          <li>Road markings, patches and manhole covers can look like potholes. That is why one unsure photo never opens a case on its own.</li>
          <li>Severity is estimated from the size of the box in the photo, not measured depth.</li>
          <li>Phone GPS can be off by tens of metres. Reports close together are merged, and the accuracy is shown.</li>
          <li>Fake-report checks reduce abuse; they cannot remove it.</li>
        </ul>
      </section>

      <section className="card principles">
        <h3>Responsible AI, built in</h3>
        {PRINCIPLES.map(([icon, title, text]) => (
          <div key={title} className="principle">
            <Icon name={icon} />
            <div><strong>{title}</strong><p>{text}</p></div>
          </div>
        ))}
      </section>

      <Link to="/ledger" className="btn btn-tonal"><Icon name="verified_user" size={18} /> See the public MRV ledger</Link>
    </main>
  )
}
