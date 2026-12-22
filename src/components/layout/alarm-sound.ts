"use client";

import * as React from "react";

const RING_EVERY_MS = 4_000;

/** Two short rising tones - loud enough to notice, no sound file needed. */
function ring(ctx: AudioContext) {
  tones(ctx, [880, 1175], 0.35, 0.3, 0.25);
}

/**
 * The refund alarm's ring (useRingBurst): louder and longer - three rising
 * pairs over about two seconds - as it rings only a few times every two
 * hours and must be heard across the room.
 */
function loudRing(ctx: AudioContext) {
  tones(ctx, [880, 1175, 880, 1175, 880, 1175], 0.32, 0.28, 0.8);
}

function tones(ctx: AudioContext, pitches: number[], step: number, length: number, peak: number) {
  const now = ctx.currentTime;
  pitches.forEach((pitch, i) => {
    const offset = i * step;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = pitch;
    gain.gain.setValueAtTime(0.0001, now + offset);
    gain.gain.exponentialRampToValueAtTime(peak, now + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + offset);
    osc.stop(now + offset + length + 0.02);
  });
}

// One audio context for every alarm on the page.
let shared: AudioContext | null = null;
const audio = () => (shared ??= new AudioContext());

/**
 * Rings every few seconds while `active`. Browsers only allow sound after the
 * person has clicked or typed on the page, so the audio is (re)started on
 * their first interaction; until then `soundBlocked` is true.
 */
export function useAlarmSound(active: boolean): { soundBlocked: boolean } {
  const [soundBlocked, setSoundBlocked] = React.useState(false);

  React.useEffect(() => {
    const unlock = () => void audio().resume().then(() => setSoundBlocked(false));
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  React.useEffect(() => {
    if (!active) return;
    const tick = () => {
      const ctx = audio();
      if (ctx.state !== "running") {
        setSoundBlocked(true);
        void ctx.resume();
        return;
      }
      ring(ctx);
    };
    tick();
    const timer = window.setInterval(tick, RING_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [active]);

  return { soundBlocked };
}

const BURST_GAP_MS = 4_000;

/**
 * Rings `times` times, a few seconds apart, once for each new `burstKey` -
 * remembered across tabs and reloads, so the same burst does not ring twice.
 * When the browser holds the sound back until the person clicks or types,
 * the burst rings on that first click.
 */
export function useRingBurst(burstKey: string | null, times = 3, storageKey = "drp-ring-burst"): { soundBlocked: boolean } {
  const [soundBlocked, setSoundBlocked] = React.useState(false);

  React.useEffect(() => {
    if (!burstKey) return;
    let rang = false;
    const timers: number[] = [];
    const play = () => {
      if (rang || window.localStorage.getItem(storageKey) === burstKey) return;
      const ctx = audio();
      if (ctx.state !== "running") {
        setSoundBlocked(true);
        void ctx.resume().then(() => {
          setSoundBlocked(false);
          play();
        });
        return;
      }
      rang = true;
      setSoundBlocked(false);
      window.localStorage.setItem(storageKey, burstKey);
      for (let i = 0; i < times; i++) timers.push(window.setTimeout(() => loudRing(ctx), i * BURST_GAP_MS));
    };
    play();
    window.addEventListener("pointerdown", play);
    window.addEventListener("keydown", play);
    return () => {
      window.removeEventListener("pointerdown", play);
      window.removeEventListener("keydown", play);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [burstKey, times, storageKey]);

  return { soundBlocked };
}
