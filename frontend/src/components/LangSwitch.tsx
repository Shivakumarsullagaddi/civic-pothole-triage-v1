import { setLang, useLang } from '../lib/i18n'
import { Icon } from './ui'

/** One tap switches the whole app between English and Kannada. Shows the language you switch TO. */
export function LangSwitch({ compact = false }: { compact?: boolean }) {
  const lang = useLang()
  const next = lang === 'kn' ? 'en' : 'kn'
  const label = next === 'kn' ? 'ಕನ್ನಡ' : 'English'
  const hint = next === 'kn' ? 'ಕನ್ನಡಕ್ಕೆ ಬದಲಿಸಿ (Switch to Kannada)' : 'Switch to English (ಇಂಗ್ಲಿಷ್‌ಗೆ ಬದಲಿಸಿ)'
  return (
    <button type="button" className={`lang-switch${compact ? ' compact' : ''}`} onClick={() => setLang(next)} title={hint} aria-label={hint}>
      <Icon name="translate" size={18} />
      <span lang={next}>{compact ? (next === 'kn' ? 'ಕ' : 'EN') : label}</span>
    </button>
  )
}
