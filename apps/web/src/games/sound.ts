type Cue = "right" | "wrong" | "place" | "finish" | "pop" | "launch";
const notes: Record<Cue, number[]> = {
  right: [523, 659],
  wrong: [294, 247],
  place: [392, 523, 784],
  finish: [523, 659, 784, 1047],
  pop: [490, 845],
  launch: [220, 440, 880],
};
const storageKey = "zhiya-muted";
let context: AudioContext | undefined;
export function muted() {
  return localStorage.getItem(storageKey) === "1";
}
export function enableSound() {
  if (muted() || !window.AudioContext) return;
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  } catch {
    /* 设备没有可用的音频输出。 */
  }
}
export function toggleMute() {
  const value = !muted();
  localStorage.setItem(storageKey, value ? "1" : "0");
  if (value) void context?.suspend().catch(() => {});
  else enableSound();
  return value;
}
export function play(cue: Cue) {
  const ctx = context;
  if (!ctx || muted()) return;
  try {
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    notes[cue].forEach((hz, i) => {
      const tone = ctx.createOscillator(),
        volume = ctx.createGain();
      const start = ctx.currentTime + i * (cue === "finish" ? 0.048 : 0.09);
      tone.frequency.value = hz;
      if (cue === "pop" || cue === "launch") {
        tone.frequency.setValueAtTime(hz, start);
        tone.frequency.exponentialRampToValueAtTime(hz * 1.8, start + 0.12);
      }
      const end = start + (cue === "finish" ? 0.46 : 0.19);
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.043, start + 0.014);
      volume.gain.exponentialRampToValueAtTime(0.0001, end);
      tone.connect(volume).connect(ctx.destination);
      tone.start(start);
      tone.stop(end);
    });
  } catch {
    /* 音频设备切换不影响答题。 */
  }
}
