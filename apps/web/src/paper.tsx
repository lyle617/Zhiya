import { useQuery } from "@tanstack/react-query";
import { useView, uuid } from "./api";
import { Guide } from "./guide";
import { useState, useEffect, useRef } from "react";
import { Archive, Camera, Plus, Save, Upload } from "lucide-react";
import type { PaperLine } from "../../api/src/paper";
import {
  client,
  send as request,
  type Action,
  type Profile,
  type Course,
} from "./api";

export async function openImage(file: File, node: HTMLCanvasElement) {
  const photo = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1800 / Math.max(photo.width, photo.height));
    node.width = Math.round(photo.width * scale);
    node.height = Math.round(photo.height * scale);
    const ctx = node.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, node.width, node.height);
    ctx.drawImage(photo, 0, 0, node.width, node.height);
  } finally {
    photo.close();
  }
}
function result(r: PaperLine) {
  if (!r.value.trim() || !r.answer.trim()) return "待核对";
  const clean = (s: string) =>
    s.trim().normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
  return clean(r.value) === clean(r.answer) ? "正确" : "错题";
}
export function Paper({
  child,
  courses,
  page,
  initialCode,
  ai,
  send,
  finish,
}: {
  child: Profile;
  courses: Course[];
  page?: string;
  initialCode?: string;
  ai: boolean;
  send: Action;
  finish: (s: string) => void;
}) {
  const [id, setId] = useState(() => page || uuid());
  const detailRef = useRef<HTMLDivElement>(null);
  const cropFiles = useRef(new Map<string, string>());
  const [paperCode, setCode] = useState(initialCode || "");
  const validCode = /^ZY-[2-9A-HJ-NP-Z]{6}$/.test(paperCode);
  const link = useQuery({
    queryKey: ["paper-code", child.id, paperCode],
    enabled: validCode,
    retry: false,
    queryFn: async () => {
      const r = await client["generated-papers"][":code"].$get({
        param: { code: paperCode },
        query: { childId: child.id },
      });
      if (!r.ok) throw Error("未找到当前孩子的巩固卷，请核对卷号。");
      return r.json();
    },
  });
  const unverified = !!paperCode && !link.data;
  const [version, setVersion] = useState(0);
  const [image, show] = useState("");
  const [rows, setRows] = useState<PaperLine[]>([]);
  const [index, select] = useState(0);
  const [unit, choose] = useState("");
  const jobKey = "zhiya-photo-" + child.id;
  const [job, watch] = useState(() =>
    page || initialCode ? "" : sessionStorage.getItem(jobKey) || "",
  );
  const [percent, progress] = useState(0);
  const [failed, setFailed] = useState(false);
  function resume(paperId: string) {
    sessionStorage.removeItem(jobKey);
    const { page, navigate } = useView.getState();
    navigate(
      "photo:" + paperId + (page.endsWith(":growth") ? ":growth" : ":home"),
      true,
    );
  }
  useEffect(() => {
    if (!job || failed) return;
    let live = true,
      timer: number;
    async function poll() {
      try {
        const response = await client["media-jobs"][":id"].$get({
          param: { id: job },
        });
        if (!live) return;
        if (!response.ok) throw Error();
        const r = await response.json();
        if (!live) return;
        progress(r.progress);
        if (r.status === "done") {
          resume(r.paperId);
          return;
        }
        if (r.status === "failed") {
          fail(r.error);
          setFailed(true);
          return;
        }
        timer = window.setTimeout(poll, 450);
      } catch {
        if (live) {
          fail("进度读取失败，请重试。");
          setFailed(true);
        }
      }
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [job, failed]);
  const [busy, wait] = useState(!!page);
  const [error, fail] = useState("");
  useEffect(() => {
    if (!page) return;
    request("paper", { id: page, child: child.id })
      .then(async (p) => {
        if (p.image) show(p.image);
        else {
          const r = await client.uploads[":childId"][":file"].$get({
            param: { childId: child.id, file: p.file },
          });
          if (!r.ok) throw Error("原图读取失败");
          const blob = await r.blob();
          const reader = new FileReader();
          reader.onload = () => show(String(reader.result));
          reader.readAsDataURL(blob);
        }
        cropFiles.current = new Map(p.crops.map((c) => [c.box, c.file]));
        setCode(p.paperCode ?? "");
        setVersion(p.version);
        setRows(p.rows);
        select(
          Math.max(
            0,
            p.rows.findIndex(
              (r: PaperLine) => !r.archived && r.status !== "ignore",
            ),
          ),
        );
      })
      .catch((e) => fail(e.message))
      .finally(() => wait(false));
  }, [page, child.id]);
  const [filter, setFilter] = useState("全部");
  function mark(r: PaperLine) {
    if (r.status === "ignore") return "ignored";
    if (r.status === "pending" || result(r) === "待核对") return "waiting";
    return result(r) === "正确" ? "good" : "bad";
  }
  const visible = rows
    .map((r, i) => i)
    .filter(
      (i) =>
        filter === "全部" ||
        mark(rows[i]) === (filter === "仅错题" ? "bad" : "waiting"),
    );
  const current = visible.includes(index) ? index : visible[0];
  const row = rows[current];
  const stamps = { ignored: "–", good: "✓", bad: "✕", waiting: "?" };
  const accepted = rows.filter((r) => !r.archived && r.status === "accept");
  const pending = rows.filter((r) => r.status === "pending").length;
  const options = (
    <>
      <option value="">选择本册课次</option>
      {courses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.subject} · {c.title}
        </option>
      ))}
    </>
  );
  function change(p: Partial<PaperLine>) {
    setRows(rows.map((r, i) => (i === current ? { ...r, ...p } : r)));
  }
  async function pick(file?: File) {
    if (!file) return;
    wait(true);
    fail("");
    try {
      const node = document.createElement("canvas");
      await openImage(file, node);
      const detected = await import("./qr")
        .then(({ decodeQrFromCanvas }) => decodeQrFromCanvas(node))
        .catch(() => null);
      if (detected && initialCode && detected !== initialCode) {
        fail("照片中的卷号与本次回传不一致，请核对试卷。");
        return;
      }
      setCode(detected ?? initialCode ?? (image ? "" : paperCode));
      show(node.toDataURL("image/jpeg", 0.9));
      cropFiles.current.clear();
      setRows([]);
      select(0);
      setId(uuid());
    } catch {
      fail("图片无法打开，请选择另一张照片。");
    } finally {
      wait(false);
    }
  }
  async function read() {
    wait(true);
    fail("");
    try {
      const res = await send("photo", {
        child: child.id,
        kind: "photo",
        paperCode: paperCode || undefined,
        image,
      });
      if ("jobId" in res) {
        if (res.paperId) resume(res.paperId);
        else {
          sessionStorage.setItem(jobKey, res.jobId);
          watch(res.jobId);
        }
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  async function save(publish: boolean) {
    wait(true);
    fail("");
    try {
      const crops: (string | null)[] = rows.map(() => null);
      if (rows.some((r) => r.box && !r.archived)) {
        const original = new Image();
        original.src = image;
        await original.decode();
        const canvas = document.createElement("canvas");
        for (const [i, row] of rows.entries()) {
          if (!row.box || row.archived) continue;
          const key = JSON.stringify(row.box);
          const cached = cropFiles.current.get(key);
          if (cached) {
            crops[i] = cached;
            continue;
          }
          const [x, y, w, h] = row.box;
          const sx = original.naturalWidth / 100,
            sy = original.naturalHeight / 100;
          canvas.width = Math.max(1, Math.round(w * sx));
          canvas.height = Math.max(1, Math.round(h * sy));
          canvas.getContext("2d")!.drawImage(original, -x * sx, -y * sy);
          const result = await request("uploads", {
            childId: child.id,
            kind: "crop",
            image: canvas.toDataURL("image/jpeg", 0.9),
          });
          cropFiles.current.set(key, result.file);
          crops[i] = result.file;
        }
      }
      const result = await send("archive", {
        crops,
        id,
        version,
        child: child.id,
        image: version ? undefined : image,
        rows,
        paperCode: paperCode || undefined,
        publish,
      });
      if ("paperId" in result && typeof result.paperId === "string") {
        resume(result.paperId);
        return;
      }
      if (!publish) finish("已暂存到学情");
      else if ("mistakes" in result && result.mistakes)
        finish("已归档，" + result.mistakes + " 道题已加入错题再练");
      else finish("已归档");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const present = new Set(rows.map((row) => row.number));
  let nextNumber = 1;
  while (present.has(String(nextNumber))) nextNumber++;
  const full = !!paperCode && (!link.data || nextNumber > link.data.count);
  const finishIgnored =
    !!paperCode &&
    full &&
    rows.some((r) => r.status === "ignore") &&
    rows.every((r) => r.archived || r.status === "ignore");
  const incomplete = accepted.find(
    (r) =>
      !r.value.trim() ||
      !r.stem.trim() ||
      !r.answer.trim() ||
      (!paperCode && !courses.some((course) => course.id === r.unit)),
  );
  const reason = incomplete
    ? "请补全第 " + incomplete.number + " 题的题干、原答、参考答案和课次。"
    : !accepted.length && !finishIgnored && pending
      ? "请核对原答和参考答案，至少确认一道题后再归档。"
      : "";
  function add() {
    if (full) return;
    const original = link.data?.questions.find(
      (q) => q.number === String(nextNumber),
    );
    setFilter("全部");
    select(rows.length);
    setRows([
      ...rows,
      {
        number: String(nextNumber),
        stem: original?.stem ?? "",
        value: "",
        answer: original?.answer ?? "",
        unit: original?.unit ?? unit,
        status: "pending",
        reason: "手动录入",
        archived: false,
      },
    ]);
  }
  return (
    <div className="stack grading">
      <h2>
        <Camera />
        整页批改 · {child.name}
      </h2>
      <ol className="paper-steps screen" aria-label="批改进度">
        {["拍照", "核对答案", "归档"].map((label, i) => (
          <li
            key={label}
            aria-current={
              i ===
              (!image && !job
                ? 0
                : accepted.length && !pending && !incomplete
                  ? 2
                  : 1)
                ? "step"
                : undefined
            }
          >
            {label}
          </li>
        ))}
      </ol>
      {!ai && !page && (
        <p className="tip">
          AI 识读暂不可用。选好照片后，点「手动补题」录入原答。
        </p>
      )}
      {!courses.length && !paperCode && (
        <p role="status">
          本册暂无课次，可先暂存，再到「画像」核对年级和册次。
        </p>
      )}
      {rows.length > 0 && pending > 0 && (
        <Guide child={child.id} step="review">
          先核对标有问号的题目。不确定的题可以暂存，稍后再看。
        </Guide>
      )}
      {!job && (!page || paperCode) && (
        <div className="stack">
          <label>
            巩固卷卷号（选填）
            <input
              placeholder="ZY-XXXXXX"
              value={paperCode}
              disabled={busy || !!page || !!initialCode || !!rows.length}
              onChange={(e) => setCode(e.target.value.trim().toUpperCase())}
            />
          </label>
          {link.data ? (
            <p className="tip" role="status">
              已关联巩固卷 {paperCode}，将按原卷标准答案核对
            </p>
          ) : (
            paperCode && (
              <p role="status">
                {!validCode
                  ? "请输入 ZY- 和 6 位卷号"
                  : (link.error?.message ?? "正在核对卷号…")}
                {!initialCode && !page && (!validCode || link.error) && (
                  <button className="link" onClick={() => setCode("")}>
                    清空卷号，按普通作业批改
                  </button>
                )}
              </p>
            )
          )}
        </div>
      )}
      {job && (
        <div className="stack" role="status">
          <p>
            {failed
              ? "批改暂停"
              : percent >= 60
                ? "正在独立复核"
                : "正在识读原卷"}
          </p>
          <progress max={100} value={percent} />
          {failed && (
            <div className="row">
              <button
                className="primary"
                onClick={async () => {
                  wait(true);
                  try {
                    const response = await client["media-jobs"][
                      ":id"
                    ].retry.$post({ param: { id: job } });
                    if (!response.ok) throw Error();
                    fail("");
                    setFailed(false);
                  } catch {
                    fail("暂时无法重试，请检查连接。");
                  } finally {
                    wait(false);
                  }
                }}
              >
                重试这一页
              </button>
              <button
                className="soft"
                onClick={() => {
                  sessionStorage.removeItem(jobKey);
                  watch("");
                  setFailed(false);
                  fail("");
                }}
              >
                重新选择
              </button>
            </div>
          )}
        </div>
      )}
      {!job && !page && !rows.length && (
        <label className="upload">
          <Upload />
          {image ? "更换照片" : "选择图片或拍照"}
          <input
            className="sr-only"
            type="file"
            accept="image/*"
            disabled={busy}
            onChange={(e) => pick(e.target.files?.[0])}
          />
        </label>
      )}
      {image && (
        <div className="paper-grid">
          <div className="paper-image">
            <img alt="作业原图" src={image} />
            {rows.map(
              (r, i) =>
                r.box &&
                visible.includes(i) && (
                  <div
                    key={i}
                    className={
                      "mark " + mark(r) + (r.box[1] < 6 ? " mark-inset" : "")
                    }
                    style={{
                      left: r.box[0] + "%",
                      top: r.box[1] + "%",
                      width: r.box[2] + "%",
                      height: r.box[3] + "%",
                    }}
                  >
                    <button
                      aria-label={"定位第" + r.number + "题"}
                      aria-pressed={current === i}
                      onClick={() => {
                        select(i);
                        if (window.matchMedia("(max-width: 760px)").matches)
                          detailRef.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "nearest",
                          });
                      }}
                    ></button>
                    <span>
                      {stamps[mark(r)]} {r.number}
                    </span>
                  </div>
                ),
            )}
          </div>
          <div className="stack sheet" ref={detailRef}>
            {row && (
              <p className="selected-question" role="status">
                已选第 {row.number} 题 ·{" "}
                {row.archived
                  ? "已归档"
                  : row.status === "ignore"
                    ? "已忽略"
                    : row.status === "pending"
                      ? "待核对"
                      : result(row)}
              </p>
            )}
            {!paperCode && !job && (
              <label>
                整页课次
                <select
                  value={unit}
                  disabled={busy}
                  onChange={(e) => {
                    const next = e.target.value;
                    choose(next);
                    if (next)
                      setRows(
                        rows.map((r) =>
                          r.archived || r.unit ? r : { ...r, unit: next },
                        ),
                      );
                  }}
                >
                  {options}
                </select>
              </label>
            )}
            {!job && !rows.length && (
              <button
                className="primary"
                disabled={busy || unverified || !ai}
                onClick={read}
              >
                <Camera />
                {busy
                  ? "正在逐题识读与核验…"
                  : ai
                    ? "交给 AI 核对"
                    : "AI 服务尚未配置"}
              </button>
            )}
            {rows.length > 0 && (
              <>
                {!paperCode && (
                  <button
                    className="soft"
                    disabled={
                      !!paperCode ||
                      !unit ||
                      busy ||
                      rows.every((r) => r.archived)
                    }
                    onClick={() =>
                      setRows(
                        rows.map((r) => (r.archived ? r : { ...r, unit })),
                      )
                    }
                  >
                    应用到全部未归档题目
                  </button>
                )}
                <div className="segments" aria-label="筛选题目">
                  {["全部", "仅错题", "仅待核对"].map((f) => (
                    <button
                      key={f}
                      aria-pressed={f === filter}
                      onClick={() => setFilter(f)}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                {!row && <p role="status">没有符合条件的题目</p>}
              </>
            )}
            {row && (
              <>
                <div className="row paper-tabs">
                  {rows.map(
                    (r, i) =>
                      visible.includes(i) && (
                        <button
                          key={i}
                          className={"soft " + mark(r)}
                          aria-pressed={current === i}
                          onClick={() => select(i)}
                        >
                          {r.number}{" "}
                          {r.archived
                            ? "已归档"
                            : r.status === "ignore"
                              ? "忽略"
                              : r.status === "pending"
                                ? "待核对"
                                : result(r)}
                        </button>
                      ),
                  )}
                </div>
                <p className="muted">
                  第 {row.number} 题 · {row.reason}
                </p>
                <fieldset className="stack" disabled={busy || row.archived}>
                  <label>
                    题干
                    <textarea
                      rows={2}
                      value={row.stem}
                      maxLength={300}
                      disabled={!!paperCode}
                      onChange={(e) => change({ stem: e.target.value })}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label>
                      原答
                      <input
                        value={row.value}
                        maxLength={80}
                        onChange={(e) => change({ value: e.target.value })}
                      />
                    </label>
                    <label>
                      参考答案
                      <input
                        value={row.answer}
                        maxLength={80}
                        disabled={!!paperCode}
                        onChange={(e) => change({ answer: e.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    本题课次
                    <select
                      value={row.unit}
                      disabled={!!paperCode}
                      onChange={(e) => change({ unit: e.target.value })}
                    >
                      {options}
                    </select>
                  </label>
                  <div className="row">
                    {(["pending", "accept", "ignore"] as const).map((s) => (
                      <button
                        key={s}
                        className="soft"
                        aria-pressed={row.status === s}
                        onClick={() => change({ status: s })}
                      >
                        {s === "pending"
                          ? "待核对"
                          : s === "accept"
                            ? "确认" +
                              (result(row) === "待核对" ? "" : result(row))
                            : "忽略"}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </>
            )}
            <button
              className="soft"
              disabled={
                !!job || busy || full || unverified || rows.length >= 80
              }
              onClick={add}
            >
              <Plus />
              手动补题
            </button>
          </div>
        </div>
      )}
      {reason && (
        <p className="tip" role="status">
          {reason}
        </p>
      )}
      {!!rows.length && (
        <div className="line">
          <p>
            待归档 {accepted.length} 题 · 错题{" "}
            {accepted.filter((r) => result(r) === "错题").length} · 待核对{" "}
            {pending} 题
          </p>
          <div className="row">
            <button
              className="soft"
              disabled={busy || unverified}
              onClick={() => save(false)}
            >
              <Save />
              暂存
            </button>
            <button
              className="primary"
              disabled={
                busy ||
                unverified ||
                !!incomplete ||
                (!accepted.length && !finishIgnored)
              }
              onClick={() => save(true)}
            >
              <Archive />
              确认归档
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
