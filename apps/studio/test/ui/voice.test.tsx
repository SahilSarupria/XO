/** A6 — speaking to XO (written into the Ask box to check before sending) and hearing its answers, when the person turns it on. */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { languageOf, resetVoice, setVoice, speakable } from '../../src/domain/voice';
import { MicButton, ReadAloud, VoiceSettings } from '../../src/ui/Voice';

type Handlers = {
  lang?: string;
  onresult?: (e: unknown) => void;
  onerror?: (e: { error: string }) => void;
  onend?: () => void;
  started: boolean;
  stopped: boolean;
};
let last: Handlers;

class FakeRecognition {
  lang = '';
  interimResults = false;
  continuous = true;
  maxAlternatives = 3;
  onresult: Handlers['onresult'] | null = null;
  onerror: Handlers['onerror'] | null = null;
  onend: Handlers['onend'] | null = null;
  constructor() {
    last = { started: false, stopped: false };
    const self = this;
    Object.defineProperty(last, 'lang', { get: () => self.lang });
    Object.defineProperty(last, 'onresult', { get: () => self.onresult });
    Object.defineProperty(last, 'onerror', { get: () => self.onerror });
    Object.defineProperty(last, 'onend', { get: () => self.onend });
  }
  start() {
    last.started = true;
  }
  stop() {
    last.stopped = true;
    this.onend?.();
  }
  abort() {}
}
const said = (parts: { t: string; final: boolean }[]) => ({
  resultIndex: 0,
  results: parts.map((p) => Object.assign([{ transcript: p.t }], { isFinal: p.final })),
});

const spoken: { text: string; lang: string }[] = [];
beforeEach(() => {
  resetVoice();
  window.localStorage.clear();
  (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = FakeRecognition;
  class Utterance {
    lang = '';
    voice: unknown;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly text: string) {}
  }
  (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = Utterance;
  (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
    cancel: vi.fn(),
    getVoices: () => [{ lang: 'hi-IN', name: 'Hindi' }],
    speak: (u: Utterance) => spoken.push({ text: u.text, lang: u.lang }),
  };
  spoken.length = 0;
});
afterEach(() => {
  delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  resetVoice();
});

function Box() {
  const [text, setText] = useState('Also,');
  return (
    <>
      <textarea aria-label="Ask XO" value={text} readOnly />
      <MicButton text={text} onText={setText} />
    </>
  );
}

describe('voice (A6)', () => {
  it('is off until the person turns it on', () => {
    render(<Box />);
    expect(screen.queryByRole('button', { name: 'Speak instead of typing' })).toBeNull();
  });

  it('writes what is said into the box as it is said, in the chosen language, and sends nothing', async () => {
    setVoice({ on: true, language: 'en-IN' });
    render(<Box />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Speak instead of typing' }));
    expect(last.started).toBe(true);
    expect(last.lang).toBe('en-IN');
    expect(screen.getByRole('button', { name: 'Stop listening' })).toHaveAttribute('aria-pressed', 'true');
    act(() => last.onresult!(said([{ t: 'kal ke renewals', final: false }])));
    expect(screen.getByLabelText('Ask XO')).toHaveValue('Also, kal ke renewals');
    act(() => last.onresult!(said([{ t: 'kal ke renewals dikhao', final: true }])));
    act(() => last.onend!());
    expect(screen.getByLabelText('Ask XO')).toHaveValue('Also, kal ke renewals dikhao');
    expect(screen.getByRole('button', { name: 'Speak instead of typing' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('says what went wrong in words', async () => {
    setVoice({ on: true, language: 'hi-IN' });
    render(<Box />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Speak instead of typing' }));
    expect(last.lang).toBe('hi-IN');
    act(() => {
      last.onerror!({ error: 'not-allowed' });
      last.onend!();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('The browser was not allowed to use the microphone');
  });

  it('reads an answer aloud in its own language, without marks, citations or links', async () => {
    setVoice({ on: true });
    render(<ReadAloud text={'**आज** 3 नवीनीकरण बाकी हैं [1]. See https://xo.example/x'} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Read aloud' }));
    expect(spoken).toEqual([{ text: 'आज 3 नवीनीकरण बाकी हैं . See a link', lang: 'hi-IN' }]);
    expect(screen.getByRole('button', { name: 'Stop reading' })).toBeInTheDocument();
    expect(languageOf('3 renewals are due')).toBe('en-IN');
    expect(speakable('[Policy](https://x.example) is `due`')).toBe('Policy is due');
  });

  it('is turned on in Settings, with what the browser does with the sound said plainly', async () => {
    render(<VoiceSettings />);
    const user = userEvent.setup();
    expect(screen.getByText(/XO gets only the text, which goes into the Ask box for you to check before you send it/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('Talk to XO, and hear its answers'));
    await user.click(screen.getByLabelText('हिंदी (Hindi)'));
    expect(JSON.parse(window.localStorage.getItem('xo.studio.voice')!)).toEqual({ on: true, language: 'hi-IN' });
  });
});
