import { type ReactNode, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Camera,
  Check,
  ChevronRight,
  Search,
  X,
  FileCheck,
  NotebookPen,
  Trash2,
} from "lucide-react";
import { cache, client, type Course } from "./api";
import { openImage } from "./paper";
const children = client.children[":cid"];
export function Evidence({
  child,
  children: header,
}: {
  child: string;
  children: ReactNode;
}) {
  const param = { cid: child };
  const [notes, setNotes] = useState<string>();
  const [error, fail] = useState("");
  const profile = useQuery({
    queryKey: ["profile", child],
    refetchInterval: 4000,
    queryFn: async () => {
      const r = await children.profile.$get({ param });
      if (!r.ok) throw Error("画像加载失败");
      return r.json();
    },
  });
  async function save(
    eid?: string,
    status: "confirmed" | "rejected" = "confirmed",
  ) {
    try {
      const r = eid
        ? await children.profile.evidences[":eid"].$patch({
            param: { ...param, eid },
            json: { status },
          })
        : await children.profile.$patch({
            param,
            json: { parent_notes: notes ?? "" },
          });
      if (!r.ok) throw Error("更新失败，请刷新后重试。");
      fail("");
      await profile.refetch();
      if (!eid) setNotes(undefined);
    } catch (e) {
      fail((e as Error).message);
    }
  }
  const data = profile.data;
  return (
    <>
      <section className="sheet stack">
        <h2>
          <FileCheck />
          学习观察与校准
        </h2>
        {data && (
          <>
            <ul className="observations">
              {data.evidences.map((e) => (
                <li key={e.id}>
                  <b>{e.label}</b>
                  <small>
                    {e.refs.length} 条依据 · 置信度{" "}
                    {Math.round(e.confidence * 100)}%
                  </small>
                  <details>
                    <summary>证据来源</summary>
                    {e.refs.map((ref) => (
                      <p key={ref}>{ref}</p>
                    ))}
                  </details>
                  <div className="row">
                    <button
                      className="soft"
                      aria-pressed={e.status === "confirmed"}
                      onClick={() => save(e.id)}
                    >
                      <Check />
                      准确
                    </button>
                    <button
                      className="soft"
                      onClick={() => save(e.id, "rejected")}
                    >
                      <X />
                      忽略
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {!data.evidences.length && (
              <p className="muted">暂无待核对的观察</p>
            )}
            <label>
              家长备注
              <textarea
                value={notes ?? data.parent_notes}
                maxLength={500}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <button
              className="soft"
              disabled={notes === undefined}
              onClick={() => save()}
            >
              保存备注
            </button>
          </>
        )}
        {(error || profile.error) && (
          <p role="alert">{error || profile.error?.message}</p>
        )}
      </section>
      <aside className="profile-summary stack">
        {header}
        <p className="summary-preview">
          {data?.compact_summary_md ??
            (profile.isError ? "摘要暂不可用" : "正在加载…")}
        </p>
      </aside>
    </>
  );
}
export function Knowledge({
  child,
  courses,
  open,
  ai,
}: {
  child: string;
  courses: Course[];
  open: (s: string) => void;
  ai: boolean;
}) {
  const [track, select] = useState<"A" | "B">("A");
  const [term, setTerm] = useState("");
  const [writing, write] = useState(false);
  const [drawer, show] = useState(false);
  const [note, say] = useState("");
  const deletion = useMutation({
    mutationFn: async ({ cid, id }: { cid: string; id: string }) => {
      const response = await children.kb.notes[":id"].$delete({
        param: { cid, id },
      });
      if (!response.ok && response.status !== 404)
        throw Error("删除失败，请刷新后重试。");
    },
    onSuccess: async (_result, { cid }) => {
      await cache.invalidateQueries({ queryKey: ["kb", cid, "B"] });
      say("校本重点已删除");
    },
  });
  const query = term.trim();
  const search = useQuery({
    queryKey: ["kb", child, track, query],
    enabled: !!query || track === "B",
    queryFn: async () => {
      const response = await children.kb.search.$post({
        param: { cid: child },
        json: { track, query },
      });
      if (!response.ok) throw Error("搜索失败，请重试。");
      return response.json();
    },
  });
  return (
    <section className="stack">
      <div className="line">
        <h1>知识库</h1>
        {track === "B" ? (
          <button className="soft" onClick={() => write(true)}>
            <NotebookPen />
            录入校本重点
          </button>
        ) : (
          <button className="soft" onClick={() => show(true)}>
            <Camera />
            拍课本校准词表
          </button>
        )}
      </div>
      <div className="segments">
        {(["A", "B"] as const).map((t) => (
          <button key={t} aria-pressed={track === t} onClick={() => select(t)}>
            {t === "A" ? "轨道 A · 预置全量库" : "轨道 B · 个人成长与校本库"}
          </button>
        ))}
      </div>
      <label>
        <Search size={18} />
        查找资料
        <input
          type="search"
          value={term}
          maxLength={120}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="知识点、字词或学习记录"
        />
      </label>
      {note && (
        <p className="success" role="status">
          {note}
        </p>
      )}
      {deletion.error && <p role="alert">{deletion.error.message}</p>}
      {search.error && <p role="alert">{search.error.message}</p>}
      {search.data?.items.map((item) => (
        <article className="sheet stack" key={item.id}>
          <div className="row">
            <span className={"pill source-" + track}>轨道 {track}</span>
            <h2>{item.title}</h2>
            {track === "B" && item.track === "school_private" && (
              <button
                type="button"
                className="link ml-auto"
                disabled={deletion.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      "删除《" + item.title + "》中的这段校本重点？",
                    )
                  ) {
                    say("");
                    deletion.mutate({ cid: child, id: item.id });
                  }
                }}
              >
                <Trash2 size={17} />
                删除
              </button>
            )}
          </div>
          <p>{item.content}</p>
          {courses.some((u) => u.id === item.node) && (
            <button className="link" onClick={() => open("sync:" + item.node)}>
              安排练习
              <ChevronRight />
            </button>
          )}
        </article>
      ))}
      {!search.data?.items.length &&
        !search.isLoading &&
        (query || track === "B") && <p>暂无匹配资料</p>}
      {track === "A" &&
        !query &&
        courses.map((c) => (
          <button
            className="list-row"
            key={c.id}
            onClick={() => open("sync:" + c.id)}
          >
            <span>
              {c.title}
              <small>
                {c.subject} · {c.section}
                {c.category ? " · " + c.category : ""}{" "}
                {c.page
                  ? (c.subject === "数学" ? " · 单元起始页 " : " · 第 ") +
                    c.page +
                    " 页"
                  : ""}
              </small>
            </span>
            <b>{c.count} 题</b>
            <ChevronRight />
          </button>
        ))}
      {writing && (
        <SchoolNote
          key={child}
          child={child}
          ai={ai}
          close={(m) => {
            write(false);
            if (m) {
              say(m);
              setTerm("");
              void cache.invalidateQueries({ queryKey: ["kb", child] });
            }
          }}
        />
      )}
      {drawer && (
        <Calibration
          child={child}
          courses={courses.filter((c) => c.subject === "语文")}
          ai={ai}
          close={(msg) => {
            show(false);
            say(msg);
          }}
        />
      )}
    </section>
  );
}
function Calibration({
  child,
  courses,
  ai,
  close,
}: {
  child: string;
  courses: Course[];
  ai: boolean;
  close: (m: string) => void;
}) {
  const [unit, pick] = useState(courses[0]?.id ?? "");
  const [words, edit] = useState(courses[0]?.terms.join("、") ?? "");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  async function apply(file?: File) {
    wait(true);
    fail("");
    try {
      const canvas = document.createElement("canvas");
      if (file) await openImage(file, canvas);
      const response = await children.kb.calibrate.$post({
        param: { cid: child },
        json: {
          unit,
          ...(file
            ? { image: canvas.toDataURL("image/jpeg", 0.86) }
            : { words: words.split(/[、，,\s]+/).filter(Boolean) }),
        },
      });
      if (!response.ok) throw Error("请核对课次、照片和词表。");
      const data = await response.json();
      if (!data.saved) {
        edit(data.words.join("、"));
        return;
      }
      await cache.invalidateQueries({ queryKey: ["catalog"] });
      await cache.invalidateQueries({ queryKey: ["kb"] });
      await cache.invalidateQueries({ queryKey: ["family"] });
      close("新词表已保存，下次听写生效。");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="drawer scrim">
      <div className="sidepanel stack" role="dialog" aria-modal="true">
        <div className="line">
          <h2>本周词表</h2>
          <button aria-label="关闭" onClick={() => close("")}>
            <X />
          </button>
        </div>
        {courses.length ? (
          <>
            <label>
              课文
              <select
                value={unit}
                disabled={busy}
                onChange={(e) => {
                  pick(e.target.value);
                  edit(
                    courses
                      .find((c) => c.id === e.target.value)!
                      .terms.join("、"),
                  );
                }}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="upload">
              <Camera />
              {ai ? "拍照或选择生字表" : "请在下方手动校准"}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                disabled={busy || !ai}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void apply(file);
                }}
              />
            </label>
            <label>
              核对词表
              <textarea
                rows={8}
                value={words}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={busy || !words.trim()}
              onClick={() => apply()}
            >
              <Check />
              {busy ? "处理中…" : "确认校准"}
            </button>
          </>
        ) : (
          <p>当前册次尚无可校准的课文。</p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}

function SchoolNote({
  child,
  ai,
  close,
}: {
  child: string;
  ai: boolean;
  close: (message?: string) => void;
}) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [subject, setSubject] = useState<"语文" | "数学" | "综合">("数学");
  return (
    <div className="drawer scrim">
      <form
        className="sidepanel stack"
        role="dialog"
        aria-modal="true"
        aria-label="录入校本重点"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          wait(true);
          fail("");
          try {
            const file = data.get("file");
            let image: string | undefined;
            if (file instanceof File && file.size) {
              const canvas = document.createElement("canvas");
              await openImage(file, canvas);
              image = canvas.toDataURL("image/jpeg", 0.86);
            }
            const content = String(data.get("content") || "").trim();
            if (!content && !image) throw Error("请填写重点或选择照片。");
            const r = await children.kb.notes.$post({
              param: { cid: child },
              json: {
                subject,
                title: String(data.get("title")),
                content,
                image,
              },
            });
            if (!r.ok) throw Error("录入失败，请检查照片与文本。");
            close("已保存 " + (await r.json()).count + " 段校本重点");
          } catch (e) {
            fail((e as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <div className="line">
          <h2>录入校本重点</h2>
          <button
            type="button"
            disabled={busy}
            aria-label="关闭"
            onClick={() => close()}
          >
            <X />
          </button>
        </div>
        <label>
          标题
          <input required name="title" maxLength={100} />
        </label>
        <label>
          学科
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value as typeof subject)}
          >
            <option>数学</option>
            <option>语文</option>
            <option>综合</option>
          </select>
        </label>
        <label>
          重点内容
          <textarea name="content" maxLength={12000} rows={8} />
        </label>
        {ai && (
          <label>
            拍照识别
            <input type="file" name="file" accept="image/*" />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          <Check />
          {busy ? "正在保存…" : "保存重点"}
        </button>
      </form>
    </div>
  );
}
