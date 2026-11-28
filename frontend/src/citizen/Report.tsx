import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, type IssueDetail, type ReportOut, type WardOut } from '../api/client'
import BoxedPhotos, { type PhotoFrame } from '../components/BoxedPhotos'
import { useAntispoof } from '../components/SpoofSwitch'
import { Hash, Icon, Meter, MrvChain, SeverityBadge, StatusPill, type MrvState } from '../components/ui'
import { deviceId } from '../lib/device'
import { pct, wardLabel } from '../lib/format'
import { official, t, tk } from '../lib/i18n'

const LocationPicker = lazy(() => import('./LocationPicker'))
const GPS_SLOW_MS = 10_000

const BURST_FRAMES = 3
const BURST_GAP_MS = 300
const SEND_STEPS = [tk('Uploading the photos'), tk('Checking the photo is genuine'), tk('Looking for the pothole'), tk('Finding the responsible office')]

type Fix = { lat: number; lng: number; accuracy: number; at: number }
type Shot = { blob: Blob; url: string }
type Step = 'capture' | 'review' | 'sending' | 'result'
type TrustSummary = { signals?: { name: string; penalty: number; detail: string; hard: boolean }[]; corroborated?: string }
type DetectionInfo = {
  frames?: { width: number; height: number; boxes: PhotoFrame['boxes'] }[]
  best_frame?: number
  severity_reasons?: string[]
  burst_score?: number
  model?: string
  repair_check?: { outcome?: string; detail?: string }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** "covers 9.6% of the frame -> high" -> "covers 9.6% of the frame: high" */
const readable = (s: string) => s.replace(/\s*->\s*/g, ': ')

/** Grab the whole video frame (edge to edge, never cropped) as a JPEG. */
function grabFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<Blob> {
  canvas.width = video.videoWidth
  canvas.height = video.videoHeight
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('Capture failed')))), 'image/jpeg', 0.9),
  )
}

/** Pair the photos this phone sent with the boxes the server found in each one. */
function framesWithBoxes(shots: Shot[], d: DetectionInfo): PhotoFrame[] {
  return shots.map((s, i) => ({
    url: s.url,
    width: d.frames?.[i]?.width ?? 0,
    height: d.frames?.[i]?.height ?? 0,
    boxes: d.frames?.[i]?.boxes ?? [],
  }))
}

const OUTCOME: Record<string, { icon: string; title: string; tone: string; text: (r: ReportOut, t: TrustSummary) => string }> = {
  accepted: {
    icon: 'check_circle', title: tk('Report accepted'), tone: 'good',
    text: (r) => (r.issue_report_count && r.issue_report_count > 1
      ? t('Merged with a pothole already on record: {n} reports now.', { n: r.issue_report_count })
      : t('A new pothole is on record and has been sent to the responsible ward office.')),
  },
  needs_review: {
    icon: 'pause_circle', title: tk('Held for confirmation'), tone: 'warn',
    text: (_, trust) => (trust.signals?.some((s) => s.name === 'uncertain_detection')
      ? t('We are not sure this is a pothole: it could be a road marking, a patch or a shadow. It stays unverified until another person reports the same spot, or a staff member checks it.')
      : t('It shows as unverified until another person reports the same pothole.')),
  },
  rejected: { icon: 'block', title: tk('Report not accepted'), tone: 'bad', text: (r) => r.reject_reason ?? t('It did not pass the photo checks.') },
  no_damage: {
    icon: 'help', title: tk('No pothole seen'), tone: 'muted',
    text: () => t('The model did not find a pothole in these photos, so nothing was sent. Try again closer, with the pothole in the middle of the frame.'),
  },
}

const REPAIR: Record<string, { title: string; tone: string }> = {
  verified_fixed: { title: tk('Repair confirmed: the pothole is gone'), tone: 'good' },
  reopened: { title: tk('Reopened: the pothole is still there'), tone: 'bad' },
  inconclusive: { title: tk('This photo could not confirm the repair'), tone: 'warn' },
}

function chainFor(r: ReportOut, d: DetectionInfo): [[MrvState, string], [MrvState, string], [MrvState, string]] {
  const repair = d.repair_check?.outcome
  const measure: [MrvState, string] = r.state === 'rejected'
    ? ['bad', t('Photo checks failed')]
    : r.state === 'no_damage' ? ['bad', t('No pothole found')] : ['done', t('Pothole found · {p}', { p: pct(d.burst_score) })]
  const report: [MrvState, string] = r.issue_id
    ? r.issue_status === 'unverified' ? ['active', t('Waiting for a second report')] : ['done', t('Sent to the ward office')]
    : repair ? ['done', t('Repair check of a fixed pothole')] : ['todo', t('Not sent')]
  const verify: [MrvState, string] = repair === 'verified_fixed'
    ? ['done', t('Repair confirmed')]
    : repair === 'reopened' ? ['bad', t('Still there: reopened')] : ['todo', t('A photo after repair confirms the fix')]
  return [measure, report, verify]
}

function AppealBox({ report, onDone }: { report: ReportOut; onDone: (r: ReportOut) => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const appeal = report.appeal as { status?: string; reason?: string } | null | undefined
  if (appeal?.status) {
    const text: Record<string, string> = {
      pending: t('Sent. A staff member will look at your photos and decide.'),
      overturned: t('A staff member accepted your report') + (appeal.reason ? `: ${appeal.reason}` : '.'),
      upheld: t('A staff member agreed with the AI') + (appeal.reason ? `: ${appeal.reason}` : '.'),
    }
    return (
      <div className={`card callout ${appeal.status === 'overturned' ? 'good' : appeal.status === 'upheld' ? 'warn' : 'info'}`}>
        <h3>{appeal.status === 'pending' ? t('Appeal sent') : appeal.status === 'overturned' ? t('Appeal accepted') : appeal.status === 'upheld' ? t('Appeal not accepted') : appeal.status}</h3>
        <p className="small">{text[appeal.status] ?? appeal.status}</p>
      </div>
    )
  }
  return (
    <div className="card stack">
      <div>
        <h3>{t('Think the AI got it wrong?')}</h3>
        <p className="small muted">{t('Ask a person to check. A staff member sees your photos and decides, and the decision is added to the public record.')}</p>
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
                placeholder={t('What should they look at? e.g. Deep pothole on the left, it was raining')} />
      {error && <p className="small bad">{error}</p>}
      <button disabled={busy || note.trim().length < 3} onClick={async () => {
        setBusy(true)
        setError(null)
        try {
          onDone(await api.appeal(report.id, deviceId(), note.trim()))
        } catch (e) {
          setError(e instanceof Error ? e.message : t('Could not send the appeal'))
        } finally {
          setBusy(false)
        }
      }}>
        <Icon name="gavel" size={18} /> {t('Ask a person to check')}
      </button>
    </div>
  )
}

export default function ReportScreen() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const uploadRef = useRef<HTMLInputElement>(null)
  const startingRef = useRef(false)

  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [fix, setFix] = useState<Fix | null>(null)
  const [gpsError, setGpsError] = useState<string | null>(null)
  // Location is asked for only when the person starts a report (camera, gallery or the button).
  const [locOn, setLocOn] = useState(false)
  const [gpsSlow, setGpsSlow] = useState(false)
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null) // dropped by hand
  const [picking, setPicking] = useState(false)
  const [shots, setShots] = useState<Shot[]>([])
  const [source, setSource] = useState<'camera' | 'upload'>('camera')
  const [step, setStep] = useState<Step>('capture')
  const [sendStep, setSendStep] = useState(0)
  const [capturing, setCapturing] = useState(false)
  const [flash, setFlash] = useState(false)
  const [result, setResult] = useState<ReportOut | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [ward, setWard] = useState<WardOut | null | undefined>(undefined) // undefined = not looked up yet
  const lastLookup = useRef<{ lat: number; lng: number } | null>(null)
  const [spoof] = useAntispoof()
  // Came from a pothole on the map ("I see it too" / "Verify the fix"): live GPS + camera at once.
  const [params] = useSearchParams()
  const targetId = params.get('target')
  const [target, setTarget] = useState<IssueDetail | null>(null)
  useEffect(() => {
    if (targetId) api.issue(targetId).then(setTarget).catch(() => setTarget(null))
  }, [targetId])

  // GPS: watch only after the person starts a report, and only while this screen is open.
  useEffect(() => {
    if (!locOn) return
    if (!('geolocation' in navigator)) {
      setGpsError(t('This browser has no location access.'))
      return
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGpsError(null)
        setFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp })
      },
      (e) => setGpsError(e.code === 1 ? t('Location permission was blocked.') : t('Location unavailable')),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [locOn])

  // No fix after a while (indoors, laptop without Wi-Fi location): offer the map pin.
  useEffect(() => {
    if (!locOn || fix) return
    const t = setTimeout(() => setGpsSlow(true), GPS_SLOW_MS)
    return () => clearTimeout(t)
  }, [locOn, fix])

  // A pin the person placed wins: GPS arriving later never moves it silently. They can switch
  // to GPS with one tap ("Use GPS instead").
  const where = pin ?? fix
  const whereSource: 'gps' | 'manual' | null = pin ? 'manual' : fix ? 'gps' : null

  // Which ward will this go to? Look up again only after moving more than ~30 m.
  useEffect(() => {
    if (!where) return
    const prev = lastLookup.current
    if (prev && Math.abs(prev.lat - where.lat) < 0.0003 && Math.abs(prev.lng - where.lng) < 0.0003) return
    lastLookup.current = { lat: where.lat, lng: where.lng }
    api.wardAt(where.lat, where.lng).then(setWard).catch(() => setWard(undefined))
  }, [where])

  const startLocation = useCallback(() => setLocOn(true), [])
  useEffect(() => {
    if (!targetId) return
    setLocOn(true)
    startCamera() // may need a tap on some browsers: the Open camera button stays as the fallback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId])

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setCameraOn(false)
  }, [])
  useEffect(() => stopCamera, [stopCamera])
  useEffect(() => () => shots.forEach((s) => URL.revokeObjectURL(s.url)), [shots])

  // Each step starts at the top, so the ward card and the result banner are in view.
  useEffect(() => {
    window.scrollTo({ top: 0 }) // never return this: newer browsers return a Promise
  }, [step])

  // Walk the progress list while the server works (informative only).
  useEffect(() => {
    if (step !== 'sending') return
    setSendStep(0)
    const t = setInterval(() => setSendStep((s) => Math.min(s + 1, SEND_STEPS.length - 1)), 700)
    return () => clearInterval(t)
  }, [step])

  async function startCamera() {
    startLocation()
    if (startingRef.current) return
    startingRef.current = true
    setCameraError(null)
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(t('The camera needs a secure (https://) address. Open the https link of this site.'))
        return
      }
      streamRef.current?.getTracks().forEach((t) => t.stop())
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      streamRef.current = stream
      const video = videoRef.current
      if (!video) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      video.srcObject = stream
      try {
        await video.play()
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') await video.play()
        else throw e
      }
      setCameraOn(true)
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      setCameraError(e instanceof DOMException && e.name === 'NotAllowedError'
        ? t('Camera permission was blocked. Allow camera access in the browser and try again.')
        : e instanceof Error ? e.message : t('Camera unavailable'))
    } finally {
      startingRef.current = false
    }
  }

  async function captureBurst() {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas || !video.videoWidth) return
    setCapturing(true)
    setFlash(true)
    setTimeout(() => setFlash(false), 180)
    try {
      const next: Shot[] = []
      for (let i = 0; i < BURST_FRAMES; i++) {
        if (i > 0) await sleep(BURST_GAP_MS)
        const blob = await grabFrame(video, canvas)
        next.push({ blob, url: URL.createObjectURL(blob) })
      }
      setShots(next)
      setSource('camera')
      setResult(null)
      setStep('review')
      stopCamera()
    } finally {
      setCapturing(false)
    }
  }

  function onUpload(files: FileList | null) {
    if (!files?.length) return
    startLocation()
    stopCamera()
    setShots([...files].slice(0, BURST_FRAMES).map((f) => ({ blob: f, url: URL.createObjectURL(f) })))
    setSource('upload')
    setResult(null)
    setStep('review')
  }

  function restart() {
    setShots([])
    setResult(null)
    setSubmitError(null)
    setStep('capture')
  }

  async function submit() {
    if (!shots.length || (!where && source !== 'upload')) return
    setSubmitError(null)
    setStep('sending')
    const form = new FormData()
    shots.forEach((s, i) => form.append('frames', s.blob, `frame_${i}.jpg`))
    if (pin) {
      form.append('lat', String(pin.lat))
      form.append('lng', String(pin.lng))
      form.append('location_source', 'manual')
    } else if (fix) {
      form.append('lat', String(fix.lat))
      form.append('lng', String(fix.lng))
      form.append('accuracy_m', String(fix.accuracy))
      form.append('location_source', 'gps')
    } // else: a gallery photo without live location: the server uses the photo's own GPS
    form.append('captured_at', new Date().toISOString())
    form.append('device_id', deviceId())
    form.append('capture_source', source)
    try {
      setResult(await api.createReport(form))
      setStep('result')
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : t('Sending failed'))
      setStep('review')
    }
  }

  const gpsTone = !fix ? (gpsError ? 'bad' : '') : fix.accuracy <= 20 ? 'good' : fix.accuracy <= 50 ? 'warn' : 'bad'
  const offerPin = !fix
  const det = (result?.detections ?? {}) as DetectionInfo
  const trust = (result?.trust_signals ?? {}) as TrustSummary
  const outcome = result ? OUTCOME[result.state] ?? OUTCOME.accepted : null
  const repair = det.repair_check
  const chain = result ? chainFor(result, det) : null

  return (
    <main className="c-main">
      {step !== 'result' && (
        <div className="c-page-head">
          <h1>{target ? (target.status === 'claimed_fixed' ? t('Verify the repair') : t('Add your photo')) : t('Report a pothole')}</h1>
          {target && (
            <div className="target-chip">
              <Icon name="my_location" size={18} />
              <span>{t('For the pothole in {where}', { where: wardLabel(target) })}</span>
              {fix && (() => {
                const m = Math.round(Math.hypot((fix.lat - target.lat) * 111_320, (fix.lng - target.lng) * 111_320 * Math.cos(target.lat * Math.PI / 180)))
                return <strong className={m > 100 ? 'far' : ''}>{m >= 1000 ? t('{km} km away', { km: (m / 1000).toFixed(1) }) : t('{m} m away', { m })}</strong>
              })()}
            </div>
          )}
          {target && fix && Math.hypot((fix.lat - target.lat) * 111_320, (fix.lng - target.lng) * 111_320 * Math.cos(target.lat * Math.PI / 180)) > 100 && (
            <div className="card callout warn small">{t('You are not at this pothole. Take the photo at the spot, so it counts for this pothole.')}</div>
          )}
          <p className="muted small">{target?.status === 'claimed_fixed'
            ? t('Point the camera at the repaired spot. If the road is smooth, the repair is verified; if the pothole is still there, it reopens.')
            : t('Take a photo. It is checked, the pothole is measured, and it goes to the right ward office with a deadline.')}</p>
        </div>
      )}

      {step !== 'result' && (
        <section className="card ward-card" aria-live="polite">
          <span className={`ward-icon ${!where ? (gpsError ? 'bad' : 'muted') : ward === null ? 'bad' : ''}`}>
            <Icon name={where ? 'location_on' : locOn ? 'location_searching' : 'location_off'} fill={!!where} />
          </span>
          <div className="ward-main">
            {where ? (
              <>
                <div className="ward-title">
                  {ward ? `${t('Ward {n}', { n: ward.ward_no })} · ${official(ward.name, ward.name_kn)}` : ward === null ? t('Outside the GBA area') : t('Finding your ward…')}
                </div>
                <div className="ward-sub">
                  {ward ? t('{corp} City Corporation', { corp: ward.corporation }) + (ward.name_kn ? ` · ${official(ward.name_kn, ward.name)}` : '')
                    : ward === null ? t('Reports here cannot be sent to a ward office.') : ''}
                </div>
              </>
            ) : !locOn ? (
              <>
                <div className="ward-title">{t('Location is asked when you report')}</div>
                <div className="ward-sub">{t('Only the pothole’s spot is stored, never your movements.')}</div>
              </>
            ) : (
              <>
                <div className="ward-title">{gpsError ? t('Location unavailable') : gpsSlow ? t('Still finding your location…') : t('Finding your location…')}</div>
                <div className="ward-sub">{gpsError ?? (gpsSlow ? t('No GPS fix yet. You can drop a pin on the map instead.') : t('Allow location so the report reaches the right office.'))}</div>
              </>
            )}
          </div>
          {whereSource === 'gps' && fix && <span className={`gps-chip ${gpsTone}`}><Icon name="my_location" size={14} />±{Math.round(fix.accuracy)} m</span>}
          {whereSource === 'manual' && (
            <button className="gps-chip warn" onClick={() => setPicking(true)} title={t('Pin placed by hand: change it')}>
              <Icon name="push_pin" size={14} />{t('Pin · change')}
            </button>
          )}
          {whereSource === 'manual' && fix && (
            <button className="btn-sm btn-tonal" onClick={() => setPin(null)} title={t('Your GPS location is available now')}>
              <Icon name="my_location" size={16} />{t('Use GPS instead (±{m} m)', { m: Math.round(fix.accuracy) })}
            </button>
          )}
          {!where && !locOn && <button className="btn-sm btn-tonal" onClick={startLocation}><Icon name="my_location" size={16} />{t('Use my location')}</button>}
          {offerPin && !pin && <button className="btn-sm" onClick={() => setPicking(true)}><Icon name="push_pin" size={16} />{t('Pick on map')}</button>}
        </section>
      )}

      {step === 'capture' && (
        <>
          <div className={`viewfinder${cameraOn ? ' live' : ''}`}>
            <video ref={videoRef} playsInline muted />
            {cameraOn && (
              <>
                <span className="vf-corner tl" /><span className="vf-corner tr" />
                <span className="vf-corner bl" /><span className="vf-corner br" />
                <span className="vf-hint">{t('Stand 1–2 m away · keep the pothole in view')}</span>
                {flash && <span className="vf-flash" />}
              </>
            )}
            {!cameraOn && (
              <div className="vf-empty">
                <span className="vf-empty-icon"><Icon name="photo_camera" size={36} /></span>
                <p>{target?.status === 'claimed_fixed' ? t('Point your camera at the repaired spot') : t('Point your camera at the pothole')}</p>
                <button className="btn-primary btn-lg" onClick={startCamera}><Icon name="videocam" /> {t('Open camera')}</button>
                <button className="btn-ghost btn-sm vf-gallery" onClick={() => { startLocation(); uploadRef.current?.click() }}>
                  <Icon name="photo_library" size={18} /> {t('or choose from gallery')}
                </button>
              </div>
            )}
          </div>
          <canvas ref={canvasRef} hidden />
          {cameraError && <p className="bad small">{cameraError}</p>}
          <div className="capture-bar">
            {cameraOn ? (
              <button className="btn-ghost btn-sm" onClick={() => { startLocation(); uploadRef.current?.click() }}>
                <Icon name="photo_library" size={18} /> {t('Gallery')}
              </button>
            ) : <span />}
            {cameraOn ? (
              <button className="shutter" onClick={captureBurst} disabled={capturing} aria-label={t('Take photo')}><span /></button>
            ) : <span />}
            <span className="tiny faint">{cameraOn ? t('Takes 3 quick frames') : t('Gallery photos get less trust')}</span>
          </div>
          <input ref={uploadRef} type="file" accept="image/*" multiple hidden onChange={(e) => onUpload(e.target.files)} />
          {!cameraOn && (
            <div className="tips">
              <span className="tip"><Icon name="center_focus_strong" />{t('Pothole in the middle')}</span>
              <span className="tip"><Icon name="wb_sunny" />{t('Daylight helps')}</span>
              <span className="tip"><Icon name="lock" />{t('Photos stay private')}</span>
            </div>
          )}
          {spoof && (
            <p className={`tiny ${spoof.enabled ? 'faint' : 'warn'}`} style={{ textAlign: 'center' }}>
              <Icon name={spoof.enabled ? 'verified_user' : 'gpp_bad'} size={14} />{' '}
              {spoof.enabled
                ? t('Fake-photo check on: photos of a phone or computer screen are not accepted.')
                : t('Fake-photo check is switched off by the city right now.')}
            </p>
          )}
        </>
      )}

      {(step === 'review' || step === 'sending') && (
        <section className="stack">
          <div className="spread">
            <h2>{t('Check your photo')}</h2>
            <span className="pill pill-muted">
              <Icon name={source === 'camera' ? 'photo_camera' : 'photo_library'} />
              {source === 'camera' ? t('Live camera · {n} frames', { n: shots.length }) : t('Gallery upload')}
            </span>
          </div>
          <div className="review-photo"><img src={shots[0]?.url} alt={t('Your photo')} /></div>
          {shots.length > 1 && (
            <div className="review-strip">{shots.map((s, i) => <img key={s.url} src={s.url} alt={t('Frame {n}', { n: i + 1 })} />)}</div>
          )}
          {submitError && (
            <div className="card callout bad small">
              {submitError}
              {submitError.startsWith('No location') && (
                <div style={{ marginTop: 8 }}><button className="btn-sm" onClick={() => setPicking(true)}><Icon name="push_pin" size={16} />{t('Pick on map')}</button></div>
              )}
            </div>
          )}
          {whereSource === 'manual' && (
            <p className="tiny warn"><Icon name="push_pin" size={14} /> {t('Location picked by hand: the report waits for one more confirmation, and it cannot confirm a repair.')}</p>
          )}
          {step === 'sending' ? (
            <div className="card" role="status">
              <ol className="send-steps">
                {SEND_STEPS.map((s, i) => (
                  <li key={s} className={i < sendStep ? 'done' : i === sendStep ? 'now' : ''}>
                    {i < sendStep ? <Icon name="check_circle" fill /> : i === sendStep ? <span className="spinner" /> : <Icon name="radio_button_unchecked" />}
                    {t(s)}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="row" style={{ display: 'grid', gridTemplateColumns: '1fr 2fr' }}>
              <button className="btn-lg" onClick={restart}><Icon name="replay" /> {t('Retake')}</button>
              <button className="btn-primary btn-lg" onClick={submit} disabled={!where && source !== 'upload'}>
                <Icon name="send" /> {where ? t('Send report') : source === 'upload' ? t('Send (photo’s location)') : t('Waiting for location…')}
              </button>
            </div>
          )}
        </section>
      )}

      {step === 'result' && result && outcome && (
        <section className="stack">
          <div className={`result-hero ${outcome.tone}`}>
            <span className="result-icon"><Icon name={outcome.icon} fill size={28} /></span>
            <div>
              <h2>{t(outcome.title)}</h2>
              <p>{outcome.text(result, trust)}</p>
            </div>
          </div>

          {chain && <MrvChain measure={chain[0]} report={chain[1]} verify={chain[2]} />}

          {repair?.outcome && REPAIR[repair.outcome] && (
            <div className={`card callout ${REPAIR[repair.outcome].tone}`}>
              <h3>{t(REPAIR[repair.outcome].title)}</h3>
              <p className="small muted">{repair.detail}</p>
            </div>
          )}

          {result.state !== 'rejected' && (
            <div className="card">
              <h3>{t('What the model saw')}</h3>
              <p className="small muted" style={{ marginBottom: 10 }}>
                {det.severity_reasons?.length ? det.severity_reasons.map(readable).map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(' · ') : t('Boxes show where the model found a pothole.')}
              </p>
              <BoxedPhotos frames={framesWithBoxes(shots, det)} bestFrame={det.best_frame} />
            </div>
          )}

          {result.issue_id && (
            <div className="card facts">
              <div><span>{t('Sent to')}</span><strong>{result.authority_name ?? t('No office (outside GBA)')}</strong></div>
              <div><span>{t('Severity')}</span><SeverityBadge severity={result.severity} /></div>
              <div><span>{t('Status')}</span>{result.issue_status ? <StatusPill status={result.issue_status} /> : <span className="faint">—</span>}</div>
              <div><span>{t('Photo trust')}</span><Meter value={result.trust_score} label={t('Trust')} /></div>
            </div>
          )}

          {(trust.signals?.length || trust.corroborated) ? (
            <div className="card">
              <h3>{t('Photo checks')}</h3>
              <ul className="reasons">
                {trust.signals?.map((s) => <li key={s.name} className={s.hard ? 'bad' : undefined}>{s.detail}</li>)}
                {trust.corroborated && <li className="good">{trust.corroborated}</li>}
              </ul>
            </div>
          ) : null}

          {['no_damage', 'needs_review', 'rejected'].includes(result.state) && <AppealBox report={result} onDone={setResult} />}

          <div className="card evidence-card">
            <div className="spread"><h3 style={{ margin: 0 }}>{t('Evidence record')}</h3><span className="pill pill-good"><Icon name="lock" />{t('Sealed')}</span></div>
            <div className="evidence-row"><span>{t('Record hash')}</span><Hash value={result.record_sha256} /></div>
            <div className="evidence-row"><span>{t('Model')}</span><span className="small">{det.model ?? '—'}</span></div>
            <div className="evidence-row"><span>{shots.length === 1 ? t('Confidence') : t('Confidence (median of frames)')}</span><span className="small">{pct(det.burst_score)}</span></div>
            <p className="tiny faint">{t('Same photos + same model and rules give the same decision. Anyone can see this record on the public ledger.')}</p>
            {result.record_sha256 && (
              <a className="small" href={`/api/v1/records/${result.record_sha256}/verify`} target="_blank" rel="noreferrer">
                <Icon name="verified" size={16} /> {t('Verify this seal yourself')}
              </a>
            )}
          </div>

          <div className="result-actions">
            {result.state === 'no_damage' || result.state === 'rejected' ? (
              <button className="btn-primary btn-lg" onClick={restart}><Icon name="photo_camera" /> {t('Take another photo')}</button>
            ) : (
              <>
                {result.issue_id && <Link className="btn btn-primary btn-lg" to={`/issue/${result.issue_id}`}><Icon name="verified_user" /> {t('View MRV record')}</Link>}
                {result.issue_id && <Link className="btn btn-lg" to={`/map?focus=${result.issue_id}`}><Icon name="map" /> {t('See it on the map')}</Link>}
                <button className="btn-lg btn-ghost" onClick={restart}><Icon name="add_a_photo" /> {result.state === 'needs_review' && trust.signals?.some((s) => s.name === 'uncertain_detection') ? t('Retake closer') : t('Report another')}</button>
              </>
            )}
          </div>
        </section>
      )}
      {picking && (
        <Suspense fallback={null}>
          <LocationPicker start={where} onClose={() => setPicking(false)} onPick={(p) => {
            setPin(p)
            setPicking(false)
            setSubmitError(null)
          }} />
        </Suspense>
      )}
    </main>
  )
}
