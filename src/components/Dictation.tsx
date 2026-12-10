// Saisie à la voix : la reconnaissance vocale du navigateur transcrit en français, au fil de la parole.
import { useEffect, useId, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { appendDictation, countWords, limitWords } from '../lib/text'
import { cx } from './ui'

const Recognition: any = typeof window !== 'undefined'
  ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null
  : null
export const dictationSupported = !!Recognition

const ERRORS: Record<string, string> = {
  'not-allowed': 'Micro refusé. Autorisez le micro pour ce site dans le navigateur.',
  'service-not-allowed': 'Micro refusé. Autorisez le micro pour ce site dans le navigateur.',
  'no-speech': 'Aucune parole détectée. Réessayez en parlant près du micro.',
  'audio-capture': 'Aucun micro détecté sur cet appareil.',
  network: 'La transcription a besoin d’une connexion internet.',
}

/** Démarre et arrête la dictée ; `onText` reçoit chaque phrase transcrite. */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<any>(null)
  const cb = useRef(onText)
  cb.current = onText
  useEffect(() => () => rec.current?.abort(), [])

  function start() {
    if (rec.current) return
    if (!Recognition) { setError('La dictée n’est pas disponible sur ce navigateur. Utilisez Chrome, Edge ou Safari, ou le micro du clavier de votre téléphone.'); return }
    const r = new Recognition()
    r.lang = 'fr-FR'; r.continuous = true; r.interimResults = true
    r.onresult = (e: any) => {
      let done = '', pending = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i][0].transcript
        if (e.results[i].isFinal) done += said; else pending += said
      }
      if (done.trim()) cb.current(done)
      setInterim(pending.trim())
    }
    r.onerror = (e: any) => { if (e.error !== 'aborted') setError(ERRORS[e.error] ?? 'La dictée s’est interrompue. Réessayez.') }
    r.onend = () => { rec.current = null; setListening(false); setInterim('') }
    setError(null)
    try { r.start(); rec.current = r; setListening(true) } catch { setError('Impossible de démarrer la dictée. Réessayez.') }
  }
  const stop = () => rec.current?.stop()
  return { listening, interim, error, toggle: () => (listening ? stop() : start()), stop }
}

export function MicButton({ listening, onClick, label }: { listening: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={listening} aria-label={listening ? 'Arrêter la dictée' : label} title={listening ? 'Arrêter la dictée' : label}
      className={cx('inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium transition-colors',
        listening ? 'border-red-200 bg-red-50 text-red-700' : 'border-brand-200 bg-brand-50 text-brand-700 hover:border-brand-300 hover:bg-brand-100')}>
      {listening ? <><Square className="size-3.5 fill-current" /><span>Arrêter</span></> : <><Mic className="size-4" /><span>Dicter</span></>}
    </button>
  )
}

function Listening({ interim }: { interim: string }) {
  return (
    <p className="mt-1.5 flex items-start gap-2 text-xs text-slate-500" aria-live="polite">
      <span className="mt-1 size-2 shrink-0 animate-pulse rounded-full bg-red-500 motion-reduce:animate-none" />
      <span>{interim ? <i>{interim}</i> : 'Je vous écoute… parlez normalement, la transcription s’écrit au fur et à mesure.'}</span>
    </p>
  )
}

/** Champ texte d'une ligne avec dictée (ex. titre d'une tâche). */
export function DictateInput({ label, value, onChange, required, placeholder, autoFocus }:
  { label: string; value: string; onChange: (v: string) => void; required?: boolean; placeholder?: string; autoFocus?: boolean }) {
  const id = useId()
  const latest = useRef(value)
  latest.current = value
  const d = useDictation((said) => onChange(appendDictation(latest.current, said).replace(/[.]$/, '')))
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="flex gap-2">
        <input id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} required={required} placeholder={placeholder} autoFocus={autoFocus} />
        <MicButton listening={d.listening} onClick={d.toggle} label={`Dicter : ${label.replace(/\s*\*$/, '').toLowerCase()}`} />
      </div>
      {d.listening && <Listening interim={d.interim} />}
      {d.error && <p className="mt-1.5 text-xs text-red-700">{d.error}</p>}
    </div>
  )
}

/** Description limitée en mots, à taper ou à dicter. */
export function DescriptionField({ label = 'Description', value, onChange, max = 100, placeholder }:
  { label?: string; value: string; onChange: (v: string) => void; max?: number; placeholder?: string }) {
  const id = useId()
  const latest = useRef(value)
  latest.current = value
  const d = useDictation((said) => {
    const next = limitWords(appendDictation(latest.current, said), Math.max(max, countWords(latest.current)))
    onChange(next)
    if (countWords(next) >= max) d.stop()
  })
  const n = countWords(value)
  return (
    <div>
      <div className="mb-1 flex items-end justify-between gap-2">
        <label htmlFor={id} className="label mb-0">{label}</label>
        <MicButton listening={d.listening} onClick={d.toggle} label={`Dicter : ${label.toLowerCase()}`} />
      </div>
      <textarea id={id} className="input min-h-24" value={value} placeholder={placeholder}
        onChange={(e) => onChange(limitWords(e.target.value, Math.max(max, countWords(value))))} />
      <div className="mt-1 flex items-start justify-between gap-3 text-xs">
        <div className="min-w-0">
          {d.listening && <Listening interim={d.interim} />}
          {d.error && <p className="text-red-700">{d.error}</p>}
        </div>
        <span className={cx('shrink-0 tabular-nums', n >= max ? 'font-medium text-amber-700' : 'text-slate-500')}>{n} / {max} mots</span>
      </div>
      {n > max && <p className="mt-1 text-xs text-amber-700">Cette description dépasse {max} mots : raccourcissez-la si possible.</p>}
    </div>
  )
}

/** Zone de texte libre (motif, remarque…) à taper ou à dicter. */
export function DictateTextarea({ label, value, onChange, required, placeholder, className = 'min-h-20' }:
  { label: string; value: string; onChange: (v: string) => void; required?: boolean; placeholder?: string; className?: string }) {
  const id = useId()
  const latest = useRef(value)
  latest.current = value
  const d = useDictation((said) => onChange(appendDictation(latest.current, said)))
  return (
    <div>
      <div className="mb-1 flex items-end justify-between gap-2">
        <label htmlFor={id} className="label mb-0">{label}</label>
        <MicButton listening={d.listening} onClick={d.toggle} label={`Dicter : ${label.replace(/\s*\*$/, '').toLowerCase()}`} />
      </div>
      <textarea id={id} className={cx('input', className)} value={value} required={required} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {d.listening && <Listening interim={d.interim} />}
      {d.error && <p className="mt-1.5 text-xs text-red-700">{d.error}</p>}
    </div>
  )
}
