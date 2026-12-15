import { useRef, useState } from "react";
import {
  Camera,
  Download,
  Printer,
  Trash2,
  Undo2,
  Upload,
  RotateCcw,
  Eraser,
} from "lucide-react";
import { openImage } from "./paper";
import type { Action, Profile, Task } from "./api";

export function PhotoTool({
  kind,
  child,
  send,
  ai,
  finish,
}: {
  kind: string;
  child: Profile;
  send: Action;
  ai: boolean;
  finish: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const changes = useRef<ImageData[]>([]);
  const original = useRef<ImageData | null>(null);
  function snapshot() {
    const node = canvas.current!;
    return node.getContext("2d")!.getImageData(0, 0, node.width, node.height);
  }
  function remember() {
    if (changes.current.length >= 6) changes.current.shift();
    changes.current.push(snapshot());
  }
  function removeInk(color: "red" | "blue") {
    remember();
    const pixels = snapshot();
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const diff = color === "red" ? r - Math.max(g, b) : b - Math.max(r, g);
      if (diff > 22) data[i] = data[i + 1] = data[i + 2] = 255;
    }
    canvas.current!.getContext("2d")!.putImageData(pixels, 0, 0);
  }
  const [has, setHas] = useState(false);
  const [width, setWidth] = useState(16);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState(crypto.randomUUID());
  const erase = kind === "erase";
  async function pick(file?: File) {
    if (!file) return;
    setError("");
    try {
      const node = canvas.current!;
      await openImage(file, node);
      if (erase) original.current = snapshot();
      changes.current = [];
      setDraft("");
      setHas(true);
      setId(crypto.randomUUID());
    } catch {
      setError("图片无法打开，请选择另一张照片。");
    }
  }
  function paint(event: React.PointerEvent<HTMLCanvasElement>, first: boolean) {
    const node = event.currentTarget;
    if (!erase || !has) return;
    const ctx = node.getContext("2d")!;
    const rect = node.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * node.width) / rect.width;
    const y = ((event.clientY - rect.top) * node.height) / rect.height;
    if (first) {
      node.setPointerCapture(event.pointerId);
      remember();
      ctx.lineCap = "round";
      ctx.strokeStyle = "white";
      ctx.lineWidth = (width * node.width) / rect.width;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 0.01, y);
    }
    if (node.hasPointerCapture(event.pointerId)) {
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  }
  async function review() {
    setBusy(true);
    setError("");
    try {
      const result = await send("photo", {
        kind: "essay",
        child: child.id,
        image: canvas.current!.toDataURL("image/jpeg", 0.84),
      });
      if ("draft" in result) setDraft(result.draft);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <h2 className="screen">{erase ? "试卷擦除" : "作文精批"}</h2>
      <label className="upload screen">
        <Upload size={21} />
        {has ? "更换照片" : "选择图片或拍照"}
        <input
          hidden
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={(e) => pick(e.target.files?.[0])}
        />
      </label>
      <canvas
        ref={canvas}
        hidden={!has}
        className={erase ? "erase" : ""}
        onPointerDown={(e) => paint(e, true)}
        onPointerMove={(e) => paint(e, false)}
      />
      {has && erase && (
        <>
          <div className="row screen">
            <button className="soft" onClick={() => removeInk("red")}>
              <Eraser />
              去红笔
            </button>
            <button className="soft" onClick={() => removeInk("blue")}>
              <Eraser />
              去蓝笔
            </button>
            <button
              className="soft"
              onClick={() => {
                remember();
                canvas
                  .current!.getContext("2d")!
                  .putImageData(original.current!, 0, 0);
              }}
            >
              <RotateCcw />
              恢复原图
            </button>
          </div>
          <div className="line screen">
            <label>
              橡皮大小{" "}
              <input
                type="range"
                min="4"
                max="50"
                value={width}
                onChange={(e) => setWidth(+e.target.value)}
              />
            </label>
            <button
              className="soft"
              onClick={() => {
                const last = changes.current.pop();
                if (last)
                  canvas.current!.getContext("2d")!.putImageData(last, 0, 0);
              }}
            >
              <Undo2 />
              撤销
            </button>
          </div>
          <button className="soft screen" onClick={() => window.print()}>
            <Printer />
            打印重练卷
          </button>
          <button
            className="primary screen"
            disabled={busy}
            onClick={async () => {
              const a = document.createElement("a");
              a.download = "知芽重练.png";
              a.href = canvas.current!.toDataURL();
              a.click();
              setBusy(true);
              setError("");
              try {
                await send("uploads", {
                  childId: child.id,
                  kind: "erased",
                  image: a.href,
                });
              } catch {
                setError("已下载，本机资料库保存失败。");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download />
            保存擦除后的试卷
          </button>
        </>
      )}
      {!erase && (
        <>
          <button
            className="primary"
            disabled={busy || !has || !ai}
            onClick={review}
          >
            <Camera />
            {busy ? "正在识读…" : ai ? "交给 AI 核对" : "AI 服务尚未配置"}
          </button>
          <label>
            家长核对稿
            <textarea
              rows={7}
              value={draft}
              maxLength={6000}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="可以直接填写或修正识读结果"
            />
          </label>
          <button
            className="soft"
            disabled={!draft.trim() || busy}
            onClick={async () => {
              try {
                await send("review", {
                  id,
                  kind: "essay",
                  child: child.id,
                  body: draft,
                });
                finish();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            确认保存
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function Receipt({
  task,
  remove,
  retry,
}: {
  task: Task;
  remove: () => void;
  retry: (index: number) => void;
}) {
  return (
    <div className="stack">
      <h2>{task.title}</h2>
      {task.items.map((item, i) => (
        <div className="print-row" key={i}>
          <p>
            {i + 1}. {item.stem}
          </p>
          {item.options && <p>{item.options.join("　　 ")}</p>}
          {task.progress[i] && (
            <p className="muted screen">
              首答 {task.progress[i].value} ·{" "}
              {task.progress[i].correct
                ? "正确"
                : task.progress[i].correction
                  ? "答错"
                  : "待订正"}
              {task.progress[i].help ? " · 首答前用过提示" : ""}
              {task.progress[i].help === null && " · 纸面作答，独立性未确认"}
              {task.progress[i].correction && (
                <>
                  <br />
                  已订正 · {task.progress[i].correction.value} ·{" "}
                  {new Date(task.progress[i].correction.at).toLocaleString(
                    "zh-CN",
                    { timeZone: "Asia/Shanghai" },
                  )}
                </>
              )}
            </p>
          )}
          {item.guide && (
            <p className="tip screen">
              {task.progress[i] && !task.progress[i].help ? "订正提示" : "提示"}{" "}
              · 第 {item.guide.level} 步 · {item.guide.hint}
            </p>
          )}
          {task.progress[i]?.correct === false && !item.voice && (
            <button className="soft screen" onClick={() => retry(i)}>
              核对错因与追练
            </button>
          )}
          <details className="screen">
            <summary>查看参考答案</summary>
            {item.answer}　{item.explanation}
          </details>
        </div>
      ))}
      <button className="primary screen" onClick={() => window.print()}>
        <Printer />
        打印题目
      </button>
      {!task.progress.length && (
        <button className="soft screen" onClick={remove}>
          <Trash2 />
          撤回任务
        </button>
      )}
    </div>
  );
}
