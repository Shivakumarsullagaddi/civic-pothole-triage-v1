import { useState } from 'react'
import { Icon } from './ui'
import { t } from '../lib/i18n'

export type PhotoBox = { x1: number; y1: number; x2: number; y2: number; score: number }
export type PhotoFrame = { url: string; width: number; height: number; boxes: PhotoBox[] }

/**
 * The original full photos with the detected pothole boxes drawn on top (SVG overlay in the
 * photo's own pixel coordinates). The photo underneath is always the untouched original.
 */
export default function BoxedPhotos({ frames, bestFrame, onDelete }: {
  frames: PhotoFrame[]
  bestFrame?: number | null
  onDelete?: (index: number) => void // admins only
}) {
  const [showBoxes, setShowBoxes] = useState(true)
  const total = frames.reduce((n, f) => n + f.boxes.length, 0)
  if (!frames.length) return null

  return (
    <div>
      <div className="boxed-bar">
        <button className="btn-sm" onClick={() => setShowBoxes((v) => !v)} aria-pressed={!showBoxes} disabled={total === 0}>
          <Icon name={showBoxes ? 'visibility_off' : 'visibility'} size={18} />
          {showBoxes ? t('Hide boxes') : t('Show boxes')}
        </button>
        <span className="muted">
          {total === 0 ? t('No pothole boxes') : frames.length === 1 ? (total === 1 ? t('1 pothole box in 1 photo') : t('{n} pothole boxes in 1 photo', { n: total })) : t('{n} pothole boxes in {m} photos', { n: total, m: frames.length })}
        </span>
      </div>
      <div className="boxed-grid">
        {frames.map((f, i) => (
          <figure key={f.url} className={`boxed-photo${i === bestFrame ? ' best' : ''}`}>
            <div className="boxed-stage">
              <img src={f.url} alt={`Photo ${i + 1}`} />
              {showBoxes && f.width > 0 && f.height > 0 && (
                <svg viewBox={`0 0 ${f.width} ${f.height}`} preserveAspectRatio="none" aria-hidden="true">
                  {f.boxes.map((b, k) => {
                    const stroke = Math.max(2, f.width / 220)
                    const label = `${Math.round(b.score * 100)}%`
                    const fs = Math.max(12, f.width / 40)
                    return (
                      <g key={k}>
                        <rect x={b.x1} y={b.y1} width={b.x2 - b.x1} height={b.y2 - b.y1} fill="none" stroke="#f59e0b" strokeWidth={stroke} rx={stroke} />
                        <rect x={b.x1} y={Math.max(0, b.y1 - fs * 1.3)} width={fs * (label.length * 0.62 + 0.6)} height={fs * 1.3} fill="#f59e0b" />
                        <text x={b.x1 + fs * 0.3} y={Math.max(fs, b.y1 - fs * 0.3)} fontSize={fs} fill="#111827" fontWeight="700"
                              fontFamily="system-ui, sans-serif">{label}</text>
                      </g>
                    )
                  })}
                </svg>
              )}
            </div>
            <figcaption className="muted">
              <span>{t('Photo {n}', { n: i + 1 })}{i === bestFrame ? ` · ${t('used for severity')}` : ''} · {f.boxes.length === 1 ? t('1 box') : t('{n} boxes', { n: f.boxes.length })}</span>
              {onDelete && (
                <button className="btn-sm btn-danger" onClick={() => onDelete(i)} title={t('Delete this photo')}>
                  <Icon name="delete" size={16} /> {t('Delete')}
                </button>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  )
}
