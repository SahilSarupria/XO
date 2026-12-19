import { useSyncExternalStore } from 'react';

/**
 * A6 — talking to XO and hearing its answers, through the browser's own speech services.
 *
 * - Off until the person turns it on (Settings, General), on this device. The choice is theirs, like the theme.
 * - Speaking: the browser turns speech into text (Chrome and Edge send the sound to their maker's speech service; Safari may do
 *   it on the device). XO receives only the text, which is put in the Ask box for the person to read before it is sent: nothing is
 *   sent or done on a word XO heard.
 * - Language: "English (India)" also hears Hinglish (Hindi said in English words, mixed with English), and writes it in English
 *   letters; "हिंदी" hears Hindi and writes it in Devanagari. Either is understood by the Ask box.
 * - Hearing: an answer is read aloud with a voice in its own language (Devanagari read by a Hindi voice when the device has one).
 *   Where the browser has no speech service, the controls are not shown.
 */
export type VoiceLanguage = 'en-IN' | 'hi-IN';
export interface VoiceChoice {
  readonly on: boolean;
  readonly language: VoiceLanguage;
}

const KEY = 'xo.studio.voice';
const DEFAULT: VoiceChoice = { on: false, language: 'en-IN' };
const listeners = new Set<() => void>();
let current: VoiceChoice | undefined;

function read(): VoiceChoice {
  if (current !== undefined) return current;
  try {
    const raw = window.localStorage.getItem(KEY);
    const v = raw === null ? {} : (JSON.parse(raw) as Partial<VoiceChoice>);
    current = { on: v.on === true, language: v.language === 'hi-IN' ? 'hi-IN' : 'en-IN' };
  } catch {
    current = DEFAULT;
  }
  return current;
}

export function setVoice(next: Partial<VoiceChoice>): void {
  current = { ...read(), ...next };
  try {
    if (!current.on && current.language === DEFAULT.language) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // kept for this visit only
  }
  listeners.forEach((l) => l());
}

/** For tests and sign-out: forget the choice read into memory. */
export function resetVoice(): void {
  current = undefined;
}

export function useVoice(): [VoiceChoice, (next: Partial<VoiceChoice>) => void] {
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    read,
  );
  return [v, setVoice];
}

// ---- what the browser offers

interface RecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface RecognitionEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { readonly error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const canListen = (): boolean => recognitionCtor() !== undefined;
export const canSpeak = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

/** What went wrong while listening, in words a person can act on. */
export function listeningProblem(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'The browser was not allowed to use the microphone. Allow it for this site, then try again.';
    case 'no-speech':
      return 'Nothing was heard. Try again, a little closer to the microphone.';
    case 'audio-capture':
      return 'No microphone was found.';
    case 'network':
      return 'The browser’s speech service could not be reached. Check the connection, or type instead.';
    case 'language-not-supported':
      return 'This browser cannot hear that language. Choose the other one in Settings, General.';
    default:
      return 'Listening stopped. Try again, or type instead.';
  }
}

export interface Listening {
  readonly stop: () => void;
}

/**
 * Listens once, until the person stops speaking: `onText` gets the words so far (and again, final, when they stop), `onEnd` is
 * called when listening ends, with a problem in words when it ended on one.
 */
export function listen(
  language: VoiceLanguage,
  onText: (text: string, final: boolean) => void,
  onEnd: (problem?: string) => void,
): Listening | undefined {
  const Ctor = recognitionCtor();
  if (Ctor === undefined) return undefined;
  const r = new Ctor();
  r.lang = language;
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  let finalText = '';
  let problem: string | undefined;
  r.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i]!;
      if (res.isFinal) finalText += res[0].transcript;
      else interim += res[0].transcript;
    }
    onText((finalText + interim).trim(), interim === '');
  };
  r.onerror = (e) => {
    if (e.error !== 'aborted') problem = listeningProblem(e.error);
  };
  r.onend = () => onEnd(problem);
  try {
    r.start();
  } catch {
    return undefined;
  }
  return { stop: () => r.stop() };
}

/** The language an answer is in, for its voice: Devanagari is Hindi; anything else is read as English (India). */
export const languageOf = (text: string): VoiceLanguage => (/[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN');

/** Text as it should be heard: no markdown marks, citation numbers or links read out. */
export function speakable(text: string): string {
  return text
    .replace(/\[(\d+)\]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);
}

/** Reads an answer aloud, stopping anything read before; `onEnd` when it is done or stopped. */
export function speak(text: string, onEnd?: () => void): boolean {
  if (!canSpeak()) return false;
  const synth = window.speechSynthesis;
  synth.cancel();
  const words = speakable(text);
  if (words === '') return false;
  const u = new window.SpeechSynthesisUtterance(words);
  const lang = languageOf(words);
  u.lang = lang;
  const voice = synth.getVoices().find((v) => v.lang === lang) ?? synth.getVoices().find((v) => v.lang.startsWith(lang.slice(0, 2)));
  if (voice !== undefined) u.voice = voice;
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  synth.speak(u);
  return true;
}

export function stopSpeaking(): void {
  if (canSpeak()) window.speechSynthesis.cancel();
}
