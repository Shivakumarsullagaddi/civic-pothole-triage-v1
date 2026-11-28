import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { v1, type V1Stats } from '../api/client'
import { Icon } from '../components/ui'
import { corporationName } from '../lib/format'
import { t, tk, useLang } from '../lib/i18n'
import { useLive } from '../lib/live'

/*
 * The front door. It pitches by itself, in order: the stakes (live open potholes), why complaints
 * die today, how Measure -> Report -> Verify fixes that, the learning loop, honest model numbers,
 * fairness, and one door per audience. Every number is live from the Open API or measured by the
 * release gate: nothing here is invented.
 */

type ModelCard = {
  model?: { file?: string; sha256?: string } | null
  rules_version?: string
  card?: Record<string, number | string | string[]>
}

const PAINS: [string, string, string][] = [
  ['assignment_late', tk('“Complaint closed”, pothole still there'), tk('A ticket can be closed only when a new citizen photo at the same spot shows the pothole is gone.')],
  ['help_center', tk('Nobody knows whose job it is'), tk('Every report is routed to the right one of 369 GBA ward offices, with a deadline by severity.')],
  ['gavel', tk('No proof either way'), tk('Every decision is sealed with SHA-256: the photos’ hashes, the exact model and rules. Anyone can check it.')],
]

const STEPS: [string, string, string, string][] = [
  ['straighten', tk('Measure'), 'ಅಳತೆ', tk('Three live frames. Fake-photo checks, then our own AI finds the pothole and rates its severity.')],
  ['campaign', tk('Report'), 'ವರದಿ', tk('Routed to the responsible ward office with a deadline. Missed deadlines escalate every hour, up to GBA.')],
  ['verified', tk('Verify'), 'ದೃಢೀಕರಣ', tk('“Fixed” counts only when a later citizen photo proves it. Otherwise the pothole reopens, in public.')],
]

const LOOP: [string, string, string][] = [
  ['photo_camera', tk('Citizens report'), tk('3-frame live photo')],
  ['memory', tk('AI decides clear cases'), tk('Unsure ones wait')],
  ['how_to_reg', tk('Officers act and decide appeals'), tk('Each decision is a label')],
  ['verified_user', tk('A better model ships'), tk('Only if it passes the release gate')],
]

function n(v: number | undefined | null): string {
  return v == null ? '…' : v.toLocaleString('en-IN')
}

function PhoneMock() {
  return (
    <figure className="lp-phone-wrap">
    <div className="lp-phone" aria-hidden="true">
      <div className="lp-phone-screen">
        <div className="lp-phone-top"><span className="lp-dot" />{t('Live camera')} · 3/3</div>
        <div className="lp-road">
          {/* A held-out test photo and the box our model really draws on it (86%). */}
          <img src="/hero-pothole.jpg" alt="" width={560} height={560} />
          <div className="lp-box" style={{ left: '1%', top: '61%', width: '98%', height: '38.5%' }}><span>{t('Pothole')} · 86%</span></div>
        </div>
        <div className="lp-phone-card">
          <Icon name="account_balance" size={18} />
          <div>
            <strong>{t('Sent to the ward office')}</strong>
            <span>{t('Deadline set · sealed record')}</span>
          </div>
          <span className="lp-due">48 h</span>
        </div>
      </div>
    </div>
    <figcaption>{t('A real test photo, and the box our model really draws on it.')}</figcaption>
    </figure>
  )
}

function Flywheel({ labels }: { labels: number | undefined }) {
  return (
    <div className="lp-loop">
      <svg viewBox="0 0 200 200" className="lp-ring" aria-hidden="true">
        <circle cx="100" cy="100" r="78" className="lp-ring-track" />
        <circle cx="100" cy="100" r="78" className="lp-ring-run" />
      </svg>
      <div className="lp-loop-center">
        <strong>{n(labels)}</strong>
        <span>{t('reports labelled by people, ready for retraining')}</span>
      </div>
      {LOOP.map(([icon], i) => (
        <span key={icon} className={`lp-mark lp-mark-${i}`} aria-hidden="true"><Icon name={icon} size={20} /></span>
      ))}
    </div>
  )
}

function LoopSteps() {
  return (
    <ol className="lp-loop-steps">
      {LOOP.map(([icon, title, sub], i) => (
        <li key={title}>
          <span className="lp-loop-no">{i + 1}</span>
          <div><strong><Icon name={icon} size={18} />{t(title)}</strong><span>{t(sub)}</span></div>
        </li>
      ))}
    </ol>
  )
}

export default function Landing() {
  const lang = useLang()
  const [s, setS] = useState<V1Stats | null>(null)
  const [m, setM] = useState<ModelCard | null>(null)
  const load = useCallback(() => {
    v1.stats().then(setS).catch(() => {})
  }, [])
  useEffect(load, [load])
  useLive(load)
  useEffect(() => {
    fetch('/api/v1/model').then((r) => (r.ok ? r.json() : null)).then(setM).catch(() => {})
  }, [])

  const card = m?.card ?? {}
  const pct = (k: string) => (typeof card[k] === 'number' ? `${Math.round((card[k] as number) * 1000) / 10}%` : '…')
  const corps = s?.by_corporation ?? []
  const maxCorp = Math.max(1, ...corps.map((c) => c.open))

  return (
    <main className="lp">
      {/* 1. Hero: the stakes, the promise, one action */}
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <span className="lp-eyebrow"><span className="lp-live-dot" />{t('Measure · Report · Verify — 369 GBA wards, live')}</span>
          <h1>{t('Potholes get reported.')}<br /><span>{t('Ours get fixed — and proved.')}</span></h1>
          <p className="lp-lead">{t('Snap a photo. Our AI checks it is real and measures the pothole, the right ward office gets a deadline, and the fix only counts when a citizen photo proves it.')}</p>
          <p className="lp-stakes">
            {s ? <Icon name="error" fill size={20} /> : <span className="spinner" style={{ width: 18, height: 18 }} />}
            {s ? t('{n} potholes are open across Bengaluru right now.', { n: n(s.open) }) : t('Loading live numbers…')}
          </p>
          <div className="lp-cta">
            <Link className="btn btn-primary btn-lg" to="/report"><Icon name="photo_camera" />{t('Report a pothole')}</Link>
            <Link className="btn btn-lg" to="/map"><Icon name="map" />{t('See the live map')}</Link>
          </div>
          <div className="lp-trust-row">
            <span><Icon name="lock" size={16} />{t('Photos never public')}</span>
            <span><Icon name="face_retouching_off" size={16} />{t('Faces and plates blurred')}</span>
            <span><Icon name="translate" size={16} />English · ಕನ್ನಡ</span>
          </div>
        </div>
        <PhoneMock />
      </section>

      {/* 2. Live pulse: loss aversion + social proof, all real */}
      <section className="lp-pulse" aria-label={t('Live numbers')}>
        <div className="lp-pulse-head"><span className="lp-live-dot" />{t('Live from the public ledger')}</div>
        <div className="lp-pulse-grid">
          <div className="lp-stat bad"><strong>{n(s?.open)}</strong><span>{t('potholes open')}</span><em>{t('{n} past their deadline', { n: n(s?.overdue) })}</em></div>
          <div className="lp-stat warn"><strong>{n(s?.escalated)}</strong><span>{t('escalated above the ward')}</span><em>{t('moved up a level, with a new deadline')}</em></div>
          <div className="lp-stat good"><strong>{n(s?.verified_fixed)}</strong><span>{s?.verified_fixed === 1 ? t('repair proved by a citizen photo') : t('repairs proved by citizen photos')}</span><em>{s?.falsely_closed === 1 ? t('1 false “fixed” claim caught') : t('{n} false “fixed” claims caught', { n: n(s?.falsely_closed) })}</em></div>
          <div className="lp-stat info"><strong>{n(s?.sealed_records)}</strong><span>{t('sealed evidence records')}</span><em>{s?.fakes_blocked === 1 ? t('1 fake photo blocked') : t('{n} fake photos blocked', { n: n(s?.fakes_blocked) })}</em></div>
        </div>
      </section>

      {/* 3. Why we built it: problem -> fix */}
      <section className="lp-section">
        <span className="lp-kicker">{t('Why we built this')}</span>
        <h2>{t('Why pothole complaints die today, and how MRV fixes it')}</h2>
        <div className="lp-pains">
          {PAINS.map(([icon, pain, fix]) => (
            <div key={pain} className="lp-pain">
              <span className="lp-pain-icon"><Icon name={icon} /></span>
              <strong>{t(pain)}</strong>
              <div className="lp-fix"><Icon name="check_circle" fill size={18} /><span>{t(fix)}</span></div>
            </div>
          ))}
        </div>
      </section>

      {/* 4. How it works: authority */}
      <section className="lp-section lp-tint">
        <span className="lp-kicker">{t('Measure · Report · Verify')}</span>
        <h2>{t('No repair counts on an officer’s word alone.')}</h2>
        <div className="lp-steps">
          {STEPS.map(([icon, title, kn, text], i) => (
            <div key={title} className="lp-step">
              <span className="lp-step-no">0{i + 1}</span>
              <span className="lp-step-icon"><Icon name={icon} /></span>
              <strong>{t(title)}{lang === 'en' && <span className="lp-kn" lang="kn"> {kn}</span>}</strong>
              <p>{t(text)}</p>
            </div>
          ))}
        </div>
        <Link className="lp-link" to="/ledger">{t('Inspect a live evidence chain')} <Icon name="arrow_forward" size={18} /></Link>
      </section>

      {/* 5. The learning loop: reciprocity and progress */}
      <section className="lp-section lp-split">
        <div>
          <span className="lp-kicker">{t('The learning loop')}</span>
          <h2>{t('Every officer decision makes the model better.')}</h2>
          <p className="lp-lead">{t('When an officer marks a pothole fixed, dismisses one, or decides an appeal, that becomes a label on the full original photo. Two citizens confirming the same spot is a label too. That is how a city-specific model is trained next.')}</p>
          <ul className="lp-checks">
            <li><Icon name="shield" size={18} />{t('Nothing retrains on its own: a new model must pass the release gate, then run in shadow mode.')}</li>
            <li><Icon name="cloud" size={18} />{t('Next: retraining on Google Cloud Vertex AI, from the labels collected here.')}</li>
            <li><Icon name="block" size={18} />{t('Fake and screen photos never become training examples.')}</li>
          </ul>
        </div>
        <div className="lp-loop-wrap">
          <Flywheel labels={s?.training_labels} />
          <LoopSteps />
        </div>
      </section>

      {/* 6. Honest AI: trust through measured numbers, including the weak one */}
      <section className="lp-section">
        <span className="lp-kicker">{t('Honest AI')}</span>
        <h2>{t('Measured, not promised.')}</h2>
        <p className="lp-lead">{t('Our own YOLO11s model runs on a plain CPU with fixed settings: the same photos always give the same decision. These are its numbers on held-out test photos, including where it is weak.')}</p>
        <div className="lp-scores">
          <div><strong>{pct('closeup_potholes_confirmed')}</strong><span>{t('close-up potholes confirmed')}</span></div>
          <div><strong>{pct('lane_markings_and_manholes_wrongly_flagged')}</strong><span>{t('lane markings and manholes wrongly flagged')}</span></div>
          <div><strong>{pct('dashcam_potholes_confirmed_india')}</strong><span>{t('dashcam potholes confirmed (India): why unsure photos wait for a second report')}</span></div>
          <div><strong>{pct('pothole_free_closeups_wrongly_confirmed')}</strong><span>{t('pothole-free close-ups wrongly confirmed')}</span></div>
        </div>
        <p className="lp-meta">
          <Icon name="fingerprint" size={16} />{t('Model')} <code>{m?.model?.file ?? '…'}</code> · SHA-256 <code>{(m?.model?.sha256 ?? '').slice(0, 12) || '…'}</code> · {t('Rules')} <code>{m?.rules_version ?? '…'}</code>
          <Link to="/how-it-works">{t('How the AI works →')}</Link>
        </p>
      </section>

      {/* 7. Fairness: social proof per area */}
      {corps.length > 0 && (
        <section className="lp-section lp-tint">
          <span className="lp-kicker">{t('Fairness')}</span>
          <h2>{t('Every area, measured on the same clock.')}</h2>
          <div className="lp-fair">
            {corps.map((c) => (
              <div key={c.corporation} className="lp-fair-row">
                <span className="lp-fair-name">{corporationName(c.corporation)}</span>
                <span className="lp-fair-bar">
                  <i style={{ width: `${(c.open / maxCorp) * 100}%` }} />
                  <b style={{ width: `${(c.overdue / maxCorp) * 100}%` }} />
                </span>
                <span className="lp-fair-num">{t('{n} open', { n: c.open })}{c.overdue ? ` · ${t('{n} overdue', { n: c.overdue })}` : ''}</span>
              </div>
            ))}
          </div>
          <Link className="lp-link" to="/ledger">{t('Open the public ledger')} <Icon name="arrow_forward" size={18} /></Link>
        </section>
      )}

      {/* 8. One door per audience */}
      <section className="lp-section">
        <h2 className="lp-center">{t('Built for the three people who fix a city')}</h2>
        <div className="lp-doors">
          <div className="lp-door"><span className="lp-door-icon c"><Icon name="directions_walk" /></span><strong>{t('Citizens')}</strong>
            <p>{t('No account needed. Report in 10 seconds and follow your pothole to a proved repair.')}</p>
            <Link className="btn btn-primary" to="/report"><Icon name="photo_camera" size={18} />{t('Report a pothole')}</Link></div>
          <div className="lp-door"><span className="lp-door-icon o"><Icon name="engineering" /></span><strong>{t('Ward officers')}</strong>
            <p>{t('A phone-first work queue: deadlines, directions, one-tap actions, and appeals decided with a reason.')}</p>
            <Link className="btn btn-teal" to="/staff"><Icon name="badge" size={18} />{t('Staff portal')}</Link></div>
          <div className="lp-door"><span className="lp-door-icon b"><Icon name="data_object" /></span><strong>{t('Builders')}</strong>
            <p>{t('A free open API: potholes as GeoJSON, ward lookup, fairness, and records anyone can verify.')}</p>
            <Link className="btn" to="/developers"><Icon name="api" size={18} />{t('Developer API')}</Link></div>
        </div>
      </section>

      {/* 9. Close */}
      <section className="lp-band">
        <h2>{t('Seen a pothole today?')}</h2>
        <p>{t('Ten seconds, one photo. The right office gets a deadline, and you can watch it until it is proved fixed.')}</p>
        <Link className="btn btn-lg lp-band-btn" to="/report"><Icon name="photo_camera" />{t('Report a pothole')}</Link>
      </section>

      <footer className="lp-footer">
        <span>{t('Data: GBA ward boundaries (Dec 2025) · map © OpenStreetMap contributors')}</span>
        <span><Link to="/how-it-works">{t('How the AI works')}</Link> · <Link to="/ledger">{t('Ledger')}</Link> · <Link to="/developers">{t('Developer API')}</Link> · <Link to="/staff">{t('Staff portal')}</Link></span>
      </footer>
    </main>
  )
}
