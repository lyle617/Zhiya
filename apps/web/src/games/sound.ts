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
export function play(cue: Cue | "knock" | "splash") {
  const ctx = context;
  if (!ctx || muted()) return;
  try {
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    if (cue === "knock" || cue === "splash") {
      const wooden = cue === "knock";
      const duration = wooden ? 0.14 : 0.38;
      const buffer = ctx.createBuffer(
        1,
        Math.floor(duration * ctx.sampleRate),
        ctx.sampleRate,
      );
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) {
        const time = i / ctx.sampleRate;
        const noise = Math.random() * 2 - 1;
        samples[i] = wooden
          ? (0.3 * Math.sin(2 * Math.PI * 270 * time) + noise * 0.12) *
            Math.exp(-time * 38)
          : noise * 0.09 * Math.exp(-time * 9);
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = wooden ? 950 : 3000;
      source.connect(filter).connect(ctx.destination);
      source.start();
      return;
    }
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
