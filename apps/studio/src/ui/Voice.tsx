import { useEffect, useRef, useState } from 'react';
import { canListen, canSpeak, listen, speak, stopSpeaking, useVoice, type Listening } from '../domain/voice';
import { Checkbox, RadioGroup } from './kit';

/**
 * A6 — the microphone in the Ask box: what the person says is written into the box as they speak, for them to read (and change)
 * before they send it. Nothing is sent on a word heard. Shown only when voice is on and the browser can listen.
 */
export function MicButton(props: { text: string; onText: (t: string) => void; disabled?: boolean }) {
  const [voice] = useVoice();
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const live = useRef<Listening | undefined>(undefined);
  const before = useRef('');
  useEffect(() => () => live.current?.stop(), []);
  if (!voice.on || !canListen()) return null;
  const start = () => {
    setProblem(undefined);
    before.current = props.text.trim() === '' ? '' : `${props.text.trim()} `;
    const l = listen(
      voice.language,
      (t) => props.onText(`${before.current}${t}`),
      (p) => {
        live.current = undefined;
        setOn(false);
        if (p !== undefined) setProblem(p);
      },
    );
    if (l === undefined) return setProblem('Listening could not start in this browser. Type instead.');
    live.current = l;
    setOn(true);
  };
  return (
    <>
      <button
        type="button"
        className="cmdbar-mic"
        aria-pressed={on}
        aria-label={on ? 'Stop listening' : 'Speak instead of typing'}
        title={on ? 'Stop listening' : 'Speak instead of typing. What you say is written here for you to check before you send it.'}
        disabled={props.disabled === true}
        onClick={() => (on ? live.current?.stop() : start())}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="9" y="3" width="6" height="12" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
      {on ? (
        <span className="visually-hidden" role="status">
          Listening
        </span>
      ) : null}
      {problem !== undefined ? (
        <span className="cmdbar-voice-problem small" role="alert">
          {problem}
        </span>
      ) : null}
    </>
  );
}

/** A6 — "Read aloud" on an answer, in the answer's own language. Shown only when voice is on and the browser can speak. */
export function ReadAloud(props: { text: string }) {
  const [voice] = useVoice();
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => (speaking ? stopSpeaking() : undefined), [speaking]);
  if (!voice.on || !canSpeak() || props.text.trim() === '') return null;
  return (
    <button
      type="button"
      className="k-link small"
      aria-pressed={speaking}
      onClick={() => {
        if (speaking) {
          stopSpeaking();
          setSpeaking(false);
        } else if (speak(props.text, () => setSpeaking(false))) setSpeaking(true);
      }}
    >
      {speaking ? 'Stop reading' : 'Read aloud'}
    </button>
  );
}

/** A6 — Settings, General: voice on or off for this person on this device, and the language XO hears. */
export function VoiceSettings() {
  const [voice, setVoice] = useVoice();
  const listens = canListen();
  const speaks = canSpeak();
  return (
    <>
      <h3>Voice</h3>
      {!listens && !speaks ? (
        <p className="muted small">This browser cannot listen or speak, so voice is not offered here.</p>
      ) : (
        <>
          <Checkbox
            label={listens ? 'Talk to XO, and hear its answers' : 'Hear XO’s answers (this browser cannot listen)'}
            checked={voice.on}
            onChange={(on) => setVoice({ on })}
          />
          {listens ? (
            <RadioGroup
              legend="XO hears"
              value={voice.language}
              onChange={(language) => setVoice({ language })}
              options={[
                { value: 'en-IN', label: 'English (India), Hinglish too' },
                { value: 'hi-IN', label: 'हिंदी (Hindi)' },
              ]}
            />
          ) : null}
          <p className="muted small">
            Your browser turns what you say into text; Chrome and Edge send the sound to their maker’s speech service to do it. XO gets only
            the text, which goes into the Ask box for you to check before you send it. Answers are read aloud by your device. The choice is
            kept on this device.
          </p>
        </>
      )}
    </>
  );
}
