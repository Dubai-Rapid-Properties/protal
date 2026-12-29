"use client";

import * as React from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Speaking a message, in English: the browser's own speech recognition (Chrome, Edge,
 * Safari, the Android and iPhone browsers) turns it into text in the message
 * box, which staff then read and send as if typed. Nothing is recorded or
 * sent to the portal; Firefox has no speech recognition, so the button is
 * not shown there.
 */

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const subscribeNothing = () => () => {};

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it for this site in the browser settings.",
  "service-not-allowed": "Microphone access is blocked. Allow it for this site in the browser settings.",
  "language-not-supported": "This browser cannot listen in English. Try Chrome or Safari.",
  network: "Speech recognition needs the internet. Check the connection.",
  "audio-capture": "No microphone was found.",
};

/**
 * The microphone button. While it listens, what is heard so far is passed to
 * onText (the box shows it as it comes); each finished phrase is kept.
 */
export function Dictation({
  base,
  onText,
  disabled,
}: {
  /** The message as it was when listening started; speech is added after it. */
  base: () => string;
  onText: (text: string) => void;
  disabled?: boolean;
}) {
  const supported = React.useSyncExternalStore(subscribeNothing, () => recognitionClass() !== null, () => false);
  const [listening, setListening] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const recognition = React.useRef<Recognition | null>(null);

  React.useEffect(() => () => recognition.current?.abort(), []);

  if (!supported) return null;

  const start = () => {
    const Class = recognitionClass();
    if (!Class) return;
    setProblem(null);
    const r = new Class();
    r.lang = "en-US";
    r.continuous = true;
    r.interimResults = true;
    const before = base();
    const joiner = before && !/\s$/.test(before) ? " " : "";
    let kept = "";
    r.onresult = (event) => {
      let heard = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) kept += result[0].transcript;
        else heard += result[0].transcript;
      }
      onText(`${before}${joiner}${(kept + heard).trim()}`);
    };
    r.onerror = (event) => {
      if (event.error !== "no-speech" && event.error !== "aborted") {
        setProblem(PROBLEMS[event.error] ?? "Could not listen. Try again.");
      }
    };
    r.onend = () => {
      setListening(false);
      recognition.current = null;
    };
    recognition.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setProblem("Could not start the microphone. Try again.");
    }
  };

  const stop = () => recognition.current?.stop();

  return (
    <div className="flex flex-wrap items-center gap-2">
      {listening ? (
        <Button type="button" variant="destructive" onClick={stop} aria-label="Stop listening">
          <Square className="fill-current" />
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-white opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-white" />
          </span>
          Listening…
        </Button>
      ) : (
        <Button type="button" variant="outline" onClick={start} disabled={disabled} aria-label="Speak the message">
          <Mic />
          Speak
        </Button>
      )}
      {problem && <p className="w-full text-xs text-[var(--destructive)]">{problem}</p>}
    </div>
  );
}
