import { useEffect, useRef, useState } from "react";
import { ASR_SAMPLE_RATE, encodeAsrWav } from "@zhiya/shared";
import { client } from "./api";

type Recognizer = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: (e: {
    results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;
  }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
  abort(): void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognizer;
  webkitSpeechRecognition?: new () => Recognizer;
};

function recordingFormat() {
  if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return;
  return [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg",
  ].find((m) => MediaRecorder.isTypeSupported?.(m));
}
async function prepareRecording(recording: Blob): Promise<Blob> {
  if (!window.AudioContext || !window.OfflineAudioContext) return recording;
  let decoder: AudioContext | undefined;
  try {
    decoder = new AudioContext();
    const audio = await decoder.decodeAudioData(await recording.arrayBuffer());
    const length = Math.ceil(audio.duration * ASR_SAMPLE_RATE);
    const offline = new OfflineAudioContext(1, length, ASR_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = audio;
    source.connect(offline.destination);
    source.start();
    const mono = await offline.startRendering();
    return new Blob([encodeAsrWav(mono.getChannelData(0))], {
      type: "audio/wav",
    });
  } catch {
    // 部分 Safari 版本能录制 MP4，但无法解码自己的录音。
    return recording;
  } finally {
    await decoder?.close().catch(() => {});
  }
}

function asData(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error());
    reader.readAsDataURL(blob);
  });
}
export function useVoiceInput({
  cloudAsr,
  hint,
  onResult,
}: {
  cloudAsr: boolean;
  hint?: string;
  onResult: (text: string) => void;
}) {
  const win = window as SpeechWindow;
  const Recognition = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  const format = cloudAsr ? recordingFormat() : undefined;
  const [reason, disable] = useState("");
  const [error, fail] = useState("");
  const [status, set] = useState<
    "idle" | "starting" | "listening" | "processing"
  >("idle");
  const run = useRef<{ cancel: () => void; stop: () => void } | null>(null);
  const unavailableReason = !window.isSecureContext
    ? "局域网 HTTP 暂不支持麦克风，请改用打字或配置 HTTPS。"
    : reason ||
      (!format && !Recognition
        ? "此设备暂不支持语音输入，可用打字或点选。"
        : "");
  useEffect(() => {
    let live = true;
    if (window.isSecureContext && navigator.mediaDevices?.enumerateDevices)
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          if (live && !devices.some((d) => d.kind === "audioinput"))
            disable("没有检测到麦克风，可用打字或点选。");
        })
        .catch(() => {});
    return () => {
      live = false;
      const current = run.current;
      run.current = null;
      current?.cancel();
    };
  }, []);
  function stop() {
    run.current?.stop();
  }
  function cancel() {
    const current = run.current;
    run.current = null;
    current?.cancel();
    set("idle");
  }
  async function start() {
    if (run.current || unavailableReason) return;
    fail("");
    set("starting");
    let timer: number | undefined;
    let release = () => {};
    const controller = new AbortController();
    const session = {
      cancel: () => {
        clearTimeout(timer);
        controller.abort();
        release();
      },
      stop: () => cancel(),
    };
    run.current = session;
    const active = () => run.current === session;
    function finish(text?: string) {
      if (!active()) return;
      clearTimeout(timer);
      run.current = null;
      release();
      set("idle");
      if (text?.trim()) onResult(text.trim());
      else fail("没有听清，请再说一次。");
    }
    function unavailable() {
      if (!active()) return;
      cancel();
      disable("麦克风暂不可用，请检查设备和录音权限。");
    }
    try {
      if (format) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        release = () => stream.getTracks().forEach((t) => t.stop());
        if (!active()) {
          release();
          return;
        }
        const recorder = new MediaRecorder(stream, { mimeType: format });
        const parts: Blob[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size) parts.push(e.data);
        };
        recorder.onerror = () => finish();
        recorder.onstop = async () => {
          if (!active()) return;
          release();
          clearTimeout(timer);
          set("processing");
          try {
            const recording = new Blob(parts, { type: format });
            if (!recording.size) throw Error();
            const blob = await prepareRecording(recording);
            if (!active()) return;
            if (blob.size > 5 * 1024 * 1024) throw Error();
            const audio = await asData(blob);
            if (!active()) return;
            const r = await client.asr.$post(
              { json: { audio, hint } },
              { init: { signal: controller.signal } },
            );
            if (!r.ok) throw Error();
            finish((await r.json()).text);
          } catch {
            if (active()) {
              finish();
              fail("转写失败，请缩短录音或改用打字、点选。");
            }
          }
        };
        recorder.start();
        session.stop = () => {
          try {
            if (recorder.state === "recording") recorder.stop();
          } catch {
            finish();
          }
        };
      } else if (Recognition) {
        const engine = new Recognition();
        engine.lang = "zh-CN";
        engine.interimResults = false;
        engine.continuous = false;
        engine.onresult = (e) => {
          const text = Array.from(e.results, (r) => r[0].transcript).join("");
          finish(text);
        };
        engine.onerror = (e) => {
          if (
            ["not-allowed", "audio-capture", "service-not-allowed"].includes(
              e.error,
            )
          )
            unavailable();
          else finish();
        };
        engine.onend = () => finish();
        engine.start();
        release = () => {
          try {
            engine.abort();
          } catch {
            /* 识别已经终止 */
          }
        };
        session.stop = () => {
          try {
            engine.stop();
          } catch {
            finish();
          }
        };
      }
      if (active()) {
        set("listening");
        timer = window.setTimeout(session.stop, 30000);
      }
    } catch {
      unavailable();
    }
  }
  return {
    start,
    stop,
    cancel,
    unavailableReason,
    error,
    listening: status === "listening",
    busy: status === "starting" || status === "processing",
  };
}
