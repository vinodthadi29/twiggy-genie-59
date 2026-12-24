'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCheck, Mic, MicOff, Square, Volume2, VolumeX } from 'lucide-react'

type RecognitionAlternative = { transcript: string; confidence?: number }
type RecognitionResult = { isFinal: boolean; length: number; [index: number]: RecognitionAlternative }
type RecognitionEvent = { resultIndex: number; results: { length: number; [index: number]: RecognitionResult } }
type RecognitionErrorEvent = { error: string }
type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike

export type VoiceLanguageId = 'en' | 'hi' | 'hinglish' | 'te'

const VOICE_LANGUAGES: Array<{ id: VoiceLanguageId; label: string; recognition: string; speech: string; note?: string }> = [
  { id: 'en', label: 'English', recognition: 'en-IN', speech: 'en-IN' },
  { id: 'hi', label: 'हिंदी', recognition: 'hi-IN', speech: 'hi-IN' },
  { id: 'hinglish', label: 'Hinglish', recognition: 'en-IN', speech: 'en-IN' },
  { id: 'te', label: 'తెలుగు (beta)', recognition: 'te-IN', speech: 'te-IN', note: 'Telugu recognition and voices depend on this browser and operating system.' },
]

type VoiceState = 'idle' | 'listening' | 'processing'

function recognitionConstructor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

function recognitionErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access for this site in your browser settings, then try again.'
    case 'no-speech':
      return 'No speech was heard. Check your microphone and tap the mic to try again.'
    case 'audio-capture':
      return 'No microphone was found on this device.'
    case 'network':
      return 'Speech recognition needs a network connection in this browser.'
    case 'language-not-supported':
      return 'This browser does not support speech recognition for the selected language. Try English or another browser.'
    case 'aborted':
      return ''
    default:
      return 'Speech recognition stopped unexpectedly. You can type your message instead.'
  }
}

function plainTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[*_#>`~]/g, '')
    .replace(/₹/g, ' rupees ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

/**
 * Browser speech input/output for the Genie composer. Voice only fills the
 * message draft, which the person can edit and then send through the exact
 * same authenticated /api/genie/chat path — it is never an order approval.
 */
export function GenieVoice({
  onTranscript,
  speechText,
  speechKey,
  disabled = false,
  busy = false,
}: {
  onTranscript: (text: string) => void
  speechText: string | null
  speechKey: string | null
  disabled?: boolean
  busy?: boolean
}) {
  const [language, setLanguage] = useState<VoiceLanguageId>('en')
  const [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [interim, setInterim] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [speakAloud, setSpeakAloud] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [supported, setSupported] = useState<{ recognition: boolean; synthesis: boolean }>({ recognition: false, synthesis: false })

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const voiceStateRef = useRef<VoiceState>('idle')
  const lastSpokenKeyRef = useRef<string | null>(null)
  const processingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onTranscriptRef = useRef(onTranscript)

  useEffect(() => {
    onTranscriptRef.current = onTranscript
  }, [onTranscript])

  // Feature detection runs after hydration so server and client HTML match.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSupported({
        recognition: Boolean(recognitionConstructor()),
        synthesis: 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined',
      })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  const option = useMemo(() => VOICE_LANGUAGES.find((item) => item.id === language) ?? VOICE_LANGUAGES[0], [language])

  const setVoiceStateSafe = useCallback((next: VoiceState) => {
    voiceStateRef.current = next
    setVoiceState(next)
  }, [])

  const cancelSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [])

  const stopListening = useCallback(() => {
    const recognition = recognitionRef.current
    recognitionRef.current = null
    if (recognition) {
      try {
        recognition.onresult = null
        recognition.onerror = null
        recognition.onend = null
        recognition.abort()
      } catch {
        // ignore abort errors
      }
    }
    if (processingTimerRef.current) {
      clearTimeout(processingTimerRef.current)
      processingTimerRef.current = null
    }
    setInterim('')
    setVoiceStateSafe('idle')
  }, [setVoiceStateSafe])

  const startListening = useCallback(() => {
    const Ctor = recognitionConstructor()
    if (!Ctor) {
      setError('Voice input is not supported in this browser. Chrome, Edge and Safari on desktop or Android offer speech recognition; Firefox does not. You can keep typing as usual.')
      return
    }
    stopListening()
    cancelSpeech()
    setError('')
    setNotice('')
    setInterim('')

    let recognition: SpeechRecognitionLike
    try {
      recognition = new Ctor()
    } catch {
      setError('Voice input could not start in this browser. Please type your message instead.')
      return
    }
    recognition.lang = option.recognition
    recognition.continuous = false
    recognition.interimResults = true
    recognition.maxAlternatives = 1

    const cleanup = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null
      setVoiceStateSafe('idle')
    }

    recognition.onstart = () => setVoiceStateSafe('listening')
    recognition.onresult = (event) => {
      let interimText = ''
      let finalText = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const transcript = result[0]?.transcript ?? ''
        if (result.isFinal) finalText += transcript
        else interimText += transcript
      }
      setInterim(interimText.trim())
      const cleaned = finalText.replace(/\s+/g, ' ').trim()
      if (!cleaned) return
      setVoiceStateSafe('processing')
      onTranscriptRef.current(cleaned)
      setNotice(`Added to your message: “${cleaned.length > 140 ? `${cleaned.slice(0, 139)}…` : cleaned}”. Review or edit it, then press Send.`)
      setInterim('')
      processingTimerRef.current = setTimeout(() => {
        setVoiceStateSafe('idle')
        processingTimerRef.current = null
      }, 450)
    }
    recognition.onerror = (event) => {
      const message = recognitionErrorMessage(event.error)
      if (message) setError(message)
      setInterim('')
      cleanup()
    }
    recognition.onend = () => {
      setInterim('')
      if (voiceStateRef.current === 'listening') cleanup()
    }

    try {
      recognition.start()
      recognitionRef.current = recognition
      setVoiceStateSafe('listening')
    } catch {
      setError('Voice input could not start. Check microphone permissions and try again.')
      setVoiceStateSafe('idle')
    }
  }, [cancelSpeech, option.recognition, setVoiceStateSafe, stopListening])

  // Speak each completed assistant reply once when speech output is on.
  useEffect(() => {
    if (!speakAloud || !supported.synthesis || disabled || busy) return
    if (!speechKey || !speechText) return
    if (lastSpokenKeyRef.current === speechKey) return
    const spoken = plainTextForSpeech(speechText)
    if (!spoken) return
    lastSpokenKeyRef.current = speechKey
    try {
      const synth = window.speechSynthesis
      synth.cancel()
      const utterance = new SpeechSynthesisUtterance(spoken)
      utterance.lang = option.speech
      utterance.rate = 1.02
      const voices = synth.getVoices()
      const exact = voices.find((voice) => voice.lang.replace('_', '-').toLowerCase() === option.speech.toLowerCase())
      const fallback = voices.find((voice) => voice.lang.toLowerCase().startsWith(option.speech.slice(0, 2).toLowerCase()))
      const voice = exact ?? fallback
      if (voice) utterance.voice = voice
      utterance.onstart = () => setSpeaking(true)
      utterance.onend = () => setSpeaking(false)
      utterance.onerror = () => setSpeaking(false)
      synth.speak(utterance)
    } catch {
      window.setTimeout(() => setSpeaking(false), 0)
    }
  }, [busy, disabled, option.speech, speakAloud, speechKey, speechText, supported.synthesis])

  // Stop speech when a new turn starts, input is disabled, or speech output is switched off.
  useEffect(() => {
    if (!(busy || disabled || !speakAloud)) return
    const timer = window.setTimeout(cancelSpeech, 0)
    return () => window.clearTimeout(timer)
  }, [busy, disabled, speakAloud, cancelSpeech])

  useEffect(() => {
    if (!(disabled || busy)) return
    const timer = window.setTimeout(stopListening, 0)
    return () => window.clearTimeout(timer)
  }, [busy, disabled, stopListening])

  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current
      if (recognition) {
        try {
          recognition.abort()
        } catch {
          // ignore
        }
      }
      if (processingTimerRef.current) clearTimeout(processingTimerRef.current)
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
    }
  }, [])

  const listening = voiceState === 'listening'
  const processing = voiceState === 'processing'

  return (
    <div className="mt-3 rounded-2xl border border-border bg-card/70 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2">
        {supported.recognition ? (
          <button
            type="button"
            onClick={listening ? stopListening : startListening}
            disabled={disabled}
            aria-pressed={listening}
            aria-label={listening ? 'Stop listening' : 'Start voice input'}
            className={`inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              listening ? 'bg-primary text-primary-foreground' : 'border border-border bg-background hover:bg-secondary'
            }`}
          >
            {listening ? <MicOff aria-hidden="true" className="size-3.5" /> : <Mic aria-hidden="true" className="size-3.5" />}
            {listening ? 'Listening…' : processing ? 'Processing…' : 'Voice input'}
            {listening && <span aria-hidden="true" className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-primary-foreground/70 motion-reduce:animate-none" /><span className="relative inline-flex size-2 rounded-full bg-primary-foreground" /></span>}
          </button>
        ) : (
          <span className="inline-flex h-9 items-center gap-2 rounded-full border border-dashed border-border px-3.5 text-xs text-muted-foreground" title="Speech recognition is not available in this browser">
            <MicOff aria-hidden="true" className="size-3.5" /> Voice input unavailable
          </span>
        )}

        <label className="sr-only" htmlFor="genie-voice-language">Voice language</label>
        <select
          id="genie-voice-language"
          value={language}
          onChange={(event) => setLanguage(event.target.value as VoiceLanguageId)}
          disabled={disabled || listening}
          className="h-9 rounded-full border border-border bg-background px-3 text-xs font-medium outline-none focus:border-primary disabled:opacity-50"
        >
          {VOICE_LANGUAGES.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>

        {supported.synthesis && (
          <button
            type="button"
            onClick={() => {
              setSpeakAloud((value) => {
                const next = !value
                if (!next) cancelSpeech()
                else lastSpokenKeyRef.current = null
                return next
              })
            }}
            aria-pressed={speakAloud}
            disabled={disabled}
            className={`inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
              speakAloud ? 'border-foreground bg-foreground text-background' : 'border-border bg-background hover:bg-secondary'
            }`}
          >
            {speakAloud ? <Volume2 aria-hidden="true" className="size-3.5" /> : <VolumeX aria-hidden="true" className="size-3.5" />}
            Read replies aloud
          </button>
        )}

        {speaking && (
          <button
            type="button"
            onClick={cancelSpeech}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-primary px-3.5 text-xs font-semibold text-primary hover:bg-primary/5"
          >
            <Square aria-hidden="true" className="size-3" /> Stop speaking
          </button>
        )}

        {listening && (
          <button
            type="button"
            onClick={stopListening}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-3.5 text-xs font-semibold hover:bg-secondary"
          >
            Stop listening
          </button>
        )}
      </div>

      {listening && (
        <p role="status" aria-live="polite" className="mt-2 px-1 text-xs leading-relaxed text-muted-foreground">
          {interim ? `Heard so far: “${interim}”` : `Listening in ${option.label}… speak naturally.`}
        </p>
      )}
      {speaking && !listening && (
        <p role="status" className="mt-2 px-1 text-xs text-muted-foreground">Reading the reply aloud…</p>
      )}
      {notice && !listening && (
        <p role="status" className="mt-2 inline-flex items-start gap-1.5 px-1 text-xs leading-relaxed text-foreground/90">
          <CheckCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-[var(--success)]" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 px-1 text-xs leading-relaxed text-primary">{error}</p>
      )}
      {option.note && <p className="mt-2 px-1 text-[10px] leading-relaxed text-muted-foreground">{option.note}</p>}
      {!supported.recognition && (
        <p className="mt-2 px-1 text-[10px] leading-relaxed text-muted-foreground">
          Voice input uses your browser&apos;s speech recognition and needs a supported browser (Chrome, Edge or Safari; Firefox is not supported) plus microphone permission. Typed messages work everywhere.
        </p>
      )}
      <p className="mt-2 px-1 text-[10px] leading-relaxed text-muted-foreground">
        Voice fills the message box so you can review and edit it before sending through the same Genie chat. Spoken words never place an order — the approval button on an exact preview is still required. Unclear speech is never treated as confirmation.
      </p>
    </div>
  )
}
