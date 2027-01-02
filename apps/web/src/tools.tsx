import { useQuery } from "@tanstack/react-query";
import { refreshFamily, send as request } from "./api";
import { DictationReview } from "./PaperDictation";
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
import { uuid, type Action, type Profile, type Task } from "./api";

// 用局部纸面亮度和最深笔画估计灰字阈值，保留深色印刷线。
function removePencil({ data, width, height }: ImageData) {
  const block = 40;
  for (let y = 0; y < height; y += block)
    for (let x = 0; x < width; x += block) {
      const right = Math.min(width, x + block),
        bottom = Math.min(height, y + block);
      let light = 0,
        dark = 255;
      for (let j = y; j < bottom; j++)
        for (let i = x; i < right; i++) {
          const p = 4 * (j * width + i);
          const l = (data[p] + data[p + 1] + data[p + 2]) / 3;
          light = Math.max(light, l);
          dark = Math.min(dark, l);
        }
      if (light - dark < 14) continue;
      const threshold = Math.max(
        light * 0.38,
        dark < light * 0.4 ? dark + (light - dark) * 0.38 : dark - 1,
      );
      for (let j = y; j < bottom; j++)
        for (let i = x; i < right; i++) {
          const p = 4 * (j * width + i);
          const max = Math.max(data[p], data[p + 1], data[p + 2]);
          const min = Math.min(data[p], data[p + 1], data[p + 2]);
          if (max - min < 28 && min > threshold && max < light - 5)
            data[p] = data[p + 1] = data[p + 2] = light;
        }
    }
}
function annotationKind(line: string) {
  const label = line.split(/[：:]/, 1)[0];
  if (/启发|提问|思考/.test(label)) return "question";
  if (/修改|错别字|建议|改进/.test(label)) return "revision";
  if (/亮点|好句|鼓励|优点/.test(label)) return "praise";
  return "";
}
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
  const [compare, setCompare] = useState(false);
  const [editing, setEditing] = useState(!ai);
  const [source, setSource] = useState("");
  const [has, setHas] = useState(false);
  const [width, setWidth] = useState(16);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState(uuid);
  const erase = kind === "erase";
  async function pick(file?: File) {
    if (!file) return;
    setError("");
    try {
      const node = canvas.current!;
      await openImage(file, node);
      if (erase) {
        original.current = snapshot();
        setSource(node.toDataURL());
      }
      setEditing(!ai);
      changes.current = [];
      setDraft("");
      setHas(true);
      setId(uuid());
    } catch {
      setError("图片无法打开，请选择另一张照片。");
    }
  }
  function paint(event: React.PointerEvent<HTMLCanvasElement>, first: boolean) {
    const node = event.currentTarget;
    if (!erase || !has || compare || !event.isPrimary) return;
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
      if ("draft" in result) {
        setDraft(result.draft);
        setEditing(false);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack tool-area">
      <h2 className="screen">{erase ? "试卷擦除" : "作文精批"}</h2>
      {!erase && !ai && (
        <p className="tip" role="status">
          AI 识读暂不可用。选好照片后，可以手动填写家长核对稿。
        </p>
      )}
      <div className={erase ? "stack" : "photo-layout"}>
        <div className="stack">
          <label className="upload screen">
            <Upload size={21} />
            {has ? "更换照片" : "选择图片或拍照"}
            <input
              className="sr-only"
              type="file"
              accept="image/*"
              disabled={busy}
              onChange={(e) => pick(e.target.files?.[0])}
            />
          </label>
          <div
            className={"board " + (erase ? "print-stage" : "")}
            hidden={!has}
          >
            {compare && (
              <img className="screen" alt="擦除前原图" src={source} />
            )}
            <canvas
              ref={canvas}
              hidden={!has || compare}
              className={erase ? "erase" : ""}
              onPointerDown={(e) => paint(e, true)}
              onPointerMove={(e) => paint(e, false)}
            />
          </div>
        </div>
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
                  const pixels = snapshot();
                  removePencil(pixels);
                  canvas.current!.getContext("2d")!.putImageData(pixels, 0, 0);
                }}
              >
                <Eraser />
                去铅笔灰字
              </button>
              <button
                className="soft compare"
                aria-pressed={compare}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setCompare(true);
                }}
                onLostPointerCapture={() => setCompare(false)}
                onPointerUp={() => setCompare(false)}
                onPointerCancel={() => setCompare(false)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") setCompare(true);
                }}
                onKeyUp={() => setCompare(false)}
                onBlur={() => setCompare(false)}
              >
                按住对比原图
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
          <div className="sheet stack">
            <button
              className="primary"
              disabled={busy || !has || !ai}
              onClick={review}
            >
              <Camera />
              {busy ? "正在识读…" : ai ? "交给 AI 核对" : "AI 服务尚未配置"}
            </button>
            <div className="segments">
              {["结构化批注", "家长核对稿"].map((title, i) => (
                <button
                  key={title}
                  aria-pressed={editing === !!i}
                  onClick={() => setEditing(!!i)}
                >
                  {title}
                </button>
              ))}
            </div>
            {!editing ? (
              <div className="stack">
                {draft.trim() ? (
                  draft
                    .trim()
                    .split(/\n+/)
                    .map((line, i) => (
                      <div
                        className={"annotation " + annotationKind(line)}
                        key={i}
                      >
                        {line.replace(/\*\*/g, "")}
                      </div>
                    ))
                ) : (
                  <p className="muted" role="status">
                    上传作文后，在这里查看亮点、修改建议和启发问题。
                  </p>
                )}
              </div>
            ) : (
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
            )}
            <button
              className="soft"
              disabled={!draft.trim() || busy}
              onClick={async () => {
                setBusy(true);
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
                } finally {
                  setBusy(false);
                }
              }}
            >
              确认保存
            </button>
          </div>
        )}
      </div>
      {!erase && (
        <p className="guide-rail">
          🛡️ 防代写护栏：仅局部点拨，不生成整篇代写范文
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function Receipt({
  reviewSheet,
  upload,
  name,
  today,
  task,
  remove,
  retry,
}: {
  upload: (code: string) => void;
  reviewSheet: (id: string) => void;
  name: string;
  today: string;
  task: Task;
  remove: () => void;
  retry: (index: number) => void;
}) {
  const [preview, setPreview] = useState(task.kind === "print");
  const [compact, setCompact] = useState(false);
  const layoutMode = compact ? "compact" : "large";
  const code = useQuery({
    queryKey: ["generated-paper", task.id, layoutMode],
    queryFn: async () => {
      const { renderQrSvg } = await import("./qr");
      const { paperCode } = await request("generated-papers", {
        taskId: task.id,
        layoutMode,
      });
      return { paperCode, svg: renderQrSvg("ZHIYA:" + paperCode) };
    },
    enabled: preview,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  return (
    <div className="stack">
      {task.origin !== "free_drill" && (
        <div className="line screen receipt-controls">
          <div className="segments">
            {["查看回执", "A4 打印预览"].map((label, i) => (
              <button
                key={label}
                aria-pressed={preview === !!i}
                onClick={() => setPreview(!!i)}
              >
                {label}
              </button>
            ))}
          </div>
          {preview && (
            <button
              className="primary"
              disabled={!code.data || code.isFetching || code.isError}
              onClick={() => window.print()}
            >
              <Printer />
              打印题目
            </button>
          )}
        </div>
      )}
      {preview && (
        <div className="segments screen">
          {["护眼大字留白版", "紧凑标准版"].map((label, i) => (
            <button
              key={label}
              disabled={code.isFetching}
              aria-pressed={compact === !!i}
              onClick={() => setCompact(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {preview && code.error && (
        <p role="alert">
          {code.error.message}
          <button onClick={() => void code.refetch()}>重试</button>
        </p>
      )}
      {task.kind === "print" && task.paperId && (
        <div className="line tip screen">
          <span>
            已核对 {task.paperResolved ?? 0}/{task.items.length} 题 · 忽略{" "}
            {task.paperIgnored ?? 0} 题 · 待补录 {task.paperMissing ?? 0} 题
          </span>
          <button className="soft" onClick={() => reviewSheet(task.paperId!)}>
            {task.paperStatus === "graded" ? "查看原卷" : "继续核对"}
          </button>
        </div>
      )}
      {preview && code.data && !task.paperId && (
        <div className="line tip screen">
          <span>
            {task.paperStatus === "graded"
              ? "已核对并归档"
              : task.paperStatus === "partial"
                ? "部分题目已归档，请在学情中继续核对原卷。"
                : "纸上答完后，拍下整页作业和右上角的卷号。"}
          </span>
          {task.paperStatus !== "graded" && task.paperStatus !== "partial" && (
            <button
              className="soft"
              onClick={() => upload(code.data.paperCode)}
            >
              拍照回传
            </button>
          )}
        </div>
      )}
      <div className="board preview print-stage" hidden={!preview}>
        <section className={"a4-sheet " + (compact ? "compact" : "large")}>
          <div className="paper-heading">
            <div>
              <h2>
                {task.title} ·{" "}
                {task.kind === "dictation" ? "听写练习" : "巩固练习"}
              </h2>
              <p className="line">
                <span>姓名　{name}</span>
                <span>日期　{today}</span>
              </p>
            </div>
            {code.data && (
              <div className="paper-code">
                <span
                  aria-label="巩固卷二维码"
                  role="img"
                  dangerouslySetInnerHTML={{
                    __html: code.data.svg,
                  }}
                />
                卷号 {code.data.paperCode}
              </div>
            )}
          </div>
          {task.items.map((item, i) => (
            <div className="print-row" key={i}>
              <p>
                {i + 1}. {item.stem}
              </p>
              {item.options && <p>{item.options.join("　　 ")}</p>}
              {item.voice ? (
                <div aria-label="听写田字格">
                  {Array.from(
                    { length: Array.from(item.voice).length },
                    (_, j) => (
                      <span key={j} className="tzg" />
                    ),
                  )}
                </div>
              ) : (
                item.subject === "数学" && (
                  <div className="work-space" aria-label="竖式演算留白" />
                )
              )}
            </div>
          ))}
        </section>
      </div>
      {!preview && (
        <div className="sheet stack screen">
          <div className="line">
            <h2>{task.title}</h2>
            <span className="muted">
              {task.kind === "print"
                ? "已核对 "
                : task.written && !task.progress.length
                  ? "已写 "
                  : "完成 "}
              {task.paperResolved ??
                task.solvedCount ??
                (task.progress.length || task.written || 0)}
              /{task.items.length}
            </span>
          </div>
          {task.written && !task.progress.length ? (
            <DictationReview task={task} onChange={refreshFamily} />
          ) : null}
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
                  {task.progress[i].help === null &&
                    " · 纸面作答，独立性未确认"}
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
                  {task.progress[i] && !task.progress[i].help
                    ? "订正提示"
                    : "提示"}{" "}
                  · 第 {item.guide.level} 步 · {item.guide.hint}
                </p>
              )}
              {task.origin !== "free_drill" &&
                task.progress[i]?.correct === false &&
                !item.voice && (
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
        </div>
      )}
      {!task.progress.length &&
        !task.written &&
        task.origin !== "free_drill" &&
        !task.started &&
        !task.solvedCount &&
        task.paperStatus !== "graded" &&
        task.paperStatus !== "partial" && (
          <button className="soft screen" onClick={remove}>
            <Trash2 />
            撤回任务
          </button>
        )}
    </div>
  );
}
