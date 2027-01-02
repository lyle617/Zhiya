import "./style.css";
import { Poems } from "./poems";
import { PaperDictation } from "./PaperDictation";
import { FamilySettings } from "./FamilySettings";
import { Guide, GuideContext, replayGuides } from "./guide";
import { Knowledge } from "./knowledge";
import { Ops } from "./ops";
import { suspendActive } from "./coach";
import { createRoot } from "react-dom/client";
import { useState, useEffect, type ReactNode } from "react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  House,
  ArrowLeft,
  UserRound,
  Smile,
  Plus,
  X,
  Sprout,
  LogIn,
  LogOut,
  Eye,
  EyeOff,
  ChartNoAxesCombined,
  ChevronRight,
  Check,
  ShieldCheck,
  Pencil,
  CircleHelp,
} from "lucide-react";
import {
  useView,
  cache,
  send,
  fetchState,
  refreshFamily,
  labels,
  gradeName,
  needsCorrection,
  type State,
  type Body,
  type Endpoint,
  type Task,
} from "./api";
import { Parent, Settings, LessonForm, arrange } from "./parent";
import { PhotoTool, Receipt } from "./tools";
import { Paper } from "./paper";
import { Drills } from "./drills";
import { ChildHome, Study, Chinese } from "./child";
import { Growth, Mistakes, isCurrent } from "./growth";
import { Weekly } from "./weekly";

function resetWorkspace() {
  sessionStorage.removeItem("child");
  sessionStorage.removeItem("view-scope");
  localStorage.setItem("zhiya-auth-change", String(Date.now()));
  location.replace("/");
}
function Login({
  parent = false,
  beforeLogin,
}: {
  parent?: boolean;
  beforeLogin?: () => Promise<void>;
}) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [visible, show] = useState(false);
  return (
    <div className={parent ? "return-login" : "auth-page"}>
      <form
        className="sheet stack account-login"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = new FormData(e.currentTarget);
          wait(true);
          fail("");
          try {
            await beforeLogin?.();
            await send("login", {
              username: String(form.get("username")),
              password: String(form.get("password")),
            });
            resetWorkspace();
          } catch (e) {
            fail((e as Error).message);
            wait(false);
          }
        }}
      >
        <h1>
          <Sprout />
          {parent ? "返回家长端" : "知芽家庭伴学"}
        </h1>
        <label>
          账号
          <input
            name="username"
            readOnly={parent}
            defaultValue={parent ? "pxc" : ""}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={64}
          />
        </label>
        <div>
          <label htmlFor="password">密码</label>
          <div className="login-password">
            <input
              id="password"
              type={visible ? "text" : "password"}
              name="password"
              autoComplete="current-password"
              required
              maxLength={128}
            />
            <button
              type="button"
              title={visible ? "隐藏密码" : "显示密码"}
              aria-label={visible ? "隐藏密码" : "显示密码"}
              aria-pressed={visible}
              onClick={() => show(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="primary">
          <LogIn />
          {busy ? "正在登录…" : parent ? "验证并返回" : "登录"}
        </button>
      </form>
    </div>
  );
}
function App() {
  const selected = useView((v) => v.profile);
  const full = useView(
    (v) =>
      v.page === "growth" ||
      v.page === "mistake" ||
      v.page.startsWith("task:") ||
      (v.page.startsWith("drill:") && !!v.page.split(":")[2]) ||
      v.page.startsWith("correct:") ||
      v.page.startsWith("receipt:") ||
      v.page === "profile",
  );
  const { data, isError, refetch } = useQuery({
    queryKey: ["family", selected, full],
    queryFn: () => fetchState(selected, full),
    refetchInterval: 8000,
  });
  useEffect(() => {
    function refresh(e: StorageEvent) {
      if (e.key === "zhiya-auth-change") {
        sessionStorage.removeItem("child");
        sessionStorage.removeItem("view-scope");
        location.replace("/");
      }
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  if (!data)
    return (
      <p className="loading">
        {isError ? (
          <>
            连接中断。
            <button className="soft" onClick={() => void refetch()}>
              重新连接
            </button>
          </>
        ) : (
          "正在打开知芽…"
        )}
      </p>
    );
  if (data.locked) return <Login />;
  return (
    <Workspace key={data.role + data.children[0].id + selected} state={data} />
  );
}
function Workspace({ state }: { state: State }) {
  const { page, profile, navigate, select } = useView();
  const child =
    state.children.find((p) => p.id === profile) || state.children[0];
  const tasks = state.tasks.filter((t) => t.child === child.id);
  const papers = (state.papers ?? []).filter((p) => p.child === child.id);
  const goals = (state.growth ?? []).filter((g) => g.child === child.id);
  function start(kind: Body<"self">["kind"], unit?: string, type?: string) {
    action("self", { kind, unit, type })
      .then((r) => navigate("task:" + r.id))
      .catch(fail);
  }
  const isChild = state.role === "child";
  const [sent, setSent] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [skipped, skip] = useState(
    () => sessionStorage.getItem("skip-profile-" + child.id) === "yes",
  );
  const firstProfile =
    !isChild && state.needsConfirmation && !skipped && page === "home";
  const [modal, setModal] = useState("");
  const [keyboardTask, useKeyboardFor] = useState("");
  const [screen, taskId, seq, chain] = page.split(":");
  const spaces: Record<string, string> = {
    photo: "整页批改",
    erase: "试卷擦除",
    essay: "作文精批",
    receipt: "练习回执",
  };
  const back = page.endsWith(":growth")
    ? "growth"
    : page.endsWith(":profile")
      ? "profile"
      : page.endsWith(":library")
        ? "library"
        : "home";
  function open(target: string) {
    const [destination, ref] = target.split(":");
    if (spaces[destination])
      navigate(destination + ":" + (ref || "") + ":" + page);
    else setModal(target);
  }
  const [message, setMessage] = useState("");
  const [elapsed, setElapsed] = useState(
    () => Number(sessionStorage.getItem("timer-" + child.id)) || 0,
  );
  const [rest, setRest] = useState(false);

  useEffect(() => {
    if (!isChild || rest) return;
    const t = setInterval(() => {
      if (!document.hidden)
        setElapsed((s) => {
          const n = s + 1;
          sessionStorage.setItem("timer-" + child.id, String(n));
          if (
            n === child.minutes * 60 ||
            (s >= child.minutes * 60 && n % 5 === 1)
          )
            void suspendActive().finally(() => setRest(true));
          return n;
        });
    }, 1000);
    return () => clearInterval(t);
  }, [isChild, rest, child.id, child.minutes]);
  useEffect(() => {
    if (message) {
      const t = setTimeout(() => setMessage(""), 3600);
      return () => clearTimeout(t);
    }
  }, [message]);
  useEffect(() => {
    function dismiss() {
      setModal("");
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") open("");
    }
    window.addEventListener("popstate", dismiss);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("popstate", dismiss);
      window.removeEventListener("keydown", escape);
    };
  }, []);
  async function action<K extends Endpoint>(path: K, body: Body<K>) {
    const r = await send(path, body);
    if (path === "plan") {
      const plan = body as Body<"plan">;
      if (plan.items.every((item) => item.kind !== "print"))
        setSent(plan.items.length);
    }
    if (path === "profile")
      await cache.invalidateQueries({ queryKey: ["profile"] });
    if (path !== "diagnose" && path !== "photo") await refreshFamily();
    return r;
  }
  function finish(value: string) {
    open("");
    setMessage(value);
  }
  function fail(e: Error) {
    setMessage(e.message);
  }
  async function leaveAccount(preview = false) {
    if (isChild) await suspendActive().catch(() => {});
    if (preview) await send("switch", { child: child.id });
    else await send("logout", {});
    resetWorkspace();
  }
  const [type, id, position] = modal.split(":");
  const task = tasks.find((t) => t.id === id);
  const source =
    type === "follow" && task
      ? {
          task: task.id,
          index: Number(position),
          item: task.items[Number(position)],
          first: task.progress[Number(position)],
        }
      : undefined;
  const selected = arrange(state, child).find(
    (c) => c.id === (source?.item.unit ?? id),
  );
  const wrongTask = tasks.find((t) =>
    t.progress.some((p, i) => needsCorrection(p) && t.items[i].unit === id),
  );
  const missed = wrongTask?.items.find(
    (q, i) => q.unit === id && needsCorrection(wrongTask.progress[i]),
  );
  let dialog: ReactNode = null;

  if (type === "handoff" && !isChild)
    dialog = (
      <section className="stack">
        <h2>把设备交给{child.name}？</h2>
        <p>切换后会锁定家长设置，返回家长端需要重新验证密码。</p>
        <button
          className="primary"
          disabled={switching}
          onClick={async () => {
            setSwitching(true);
            try {
              await leaveAccount(true);
            } catch (e) {
              fail(e as Error);
              setSwitching(false);
            }
          }}
        >
          <Smile />
          切换到孩子端
        </button>
        <button className="soft" disabled={switching} onClick={() => open("")}>
          留在家长端
        </button>
      </section>
    );
  if (type === "return" && isChild)
    dialog = (
      <Login
        parent
        beforeLogin={async () => {
          await suspendActive();
        }}
      />
    );

  if (["edit", "new"].includes(type))
    dialog = (
      <Settings
        profile={type === "edit" ? child : undefined}
        save={async (p) => {
          try {
            const r = await action("profile", p);
            select(r.id);
            finish("已保存档案");
          } catch (e) {
            fail(e as Error);
          }
        }}
      />
    );
  if (["sync", "print", "retry", "follow"].includes(type))
    dialog = (
      <LessonForm
        onPrinted={(id) => {
          open("");
          navigate("receipt:" + id + ":" + back);
        }}
        state={state}
        child={child}
        send={action}
        finish={finish}
        initial={selected}
        original={source?.item.stem ?? missed?.stem}
        source={source}
        kind={type === "sync" || type === "print" ? type : "mistake"}
      />
    );
  let workspace: ReactNode = null;
  const receipt = tasks.find((t) => t.id === taskId);
  function leave(note: string) {
    navigate(back);
    finish(note);
  }
  if (screen === "photo")
    workspace = (
      <Paper
        key={page}
        initialCode={seq?.startsWith("ZY-") ? seq : undefined}
        page={taskId || undefined}
        courses={arrange(state, child)}
        child={child}
        ai={state.features.vision}
        send={action}
        finish={leave}
      />
    );
  if (["essay", "erase"].includes(screen))
    workspace = (
      <PhotoTool
        key={page}
        child={child}
        kind={screen}
        send={action}
        ai={state.features.essay}
        finish={() => leave("核对稿已保存到学情")}
      />
    );
  if (screen === "receipt" && receipt)
    workspace = (
      <Receipt
        reviewSheet={(id) => navigate("photo:" + id + ":" + back)}
        key={receipt.id}
        upload={(code) => navigate("photo::" + code + ":" + back)}
        name={child.name}
        today={state.today}
        task={receipt}
        retry={(i) => {
          if (
            !arrange(state, child).some((u) => u.id === receipt.items[i].unit)
          ) {
            setMessage("请先切换到这道题所在的册次。");
            return;
          }
          open("follow:" + receipt.id + ":" + i);
        }}
        remove={() =>
          action("cancel", { task: taskId })
            .then(() => leave("已撤回"))
            .catch(fail)
        }
      />
    );

  const studying =
    (screen === "task" || screen === "correct") && isChild
      ? tasks.find(
          (t) =>
            t.id === taskId && (screen === "correct" || t.kind !== "print"),
        )
      : null;
  const nav = [
    ["home", "首页", House],
    ["growth", "学情", ChartNoAxesCombined],
    ["library", "知识库", BookOpen],
    ["profile", "画像", UserRound],
  ] as const;
  return (
    <GuideContext.Provider
      value={{ role: state.role, hidePlan: firstProfile || sent > 0 }}
    >
      <header>
        <div className="shell line">
          <button className="brand" onClick={() => navigate("home")}>
            <Sprout />
            知芽
          </button>
          {isChild &&
          (studying ||
            screen === "drill" ||
            screen === "poems") ? null : isChild ? (
            <nav>
              <button
                aria-current={page === "home"}
                onClick={() => navigate("home")}
              >
                <House />
                今日清单
              </button>
              <button
                aria-current={page === "mistake" || screen === "correct"}
                onClick={() => navigate("mistake")}
              >
                <BookOpen />
                错题再练
              </button>
              <button
                aria-current={page === "growth"}
                onClick={() => navigate("growth")}
              >
                <ChartNoAxesCombined />
                我的成长
              </button>
            </nav>
          ) : (
            <nav>
              {nav.map(([id, name, Icon]) => (
                <button
                  key={id}
                  aria-current={page === id}
                  onClick={() => navigate(id)}
                >
                  <Icon />
                  {name}
                </button>
              ))}
            </nav>
          )}
          <div className="row auth-actions">
            {!isChild && (
              <button className="soft" onClick={() => open("handoff")}>
                <Smile />
                孩子端
              </button>
            )}
            {isChild && (
              <button className="soft" onClick={() => open("return")}>
                <UserRound />
                家长端
              </button>
            )}
            <button
              className="soft"
              title="退出登录"
              aria-label="退出登录"
              onClick={() => leaveAccount().catch(fail)}
            >
              <LogOut />
              {isChild && "退出"}
            </button>
          </div>
        </div>
      </header>
      <div className={"shell body " + (isChild ? "child-zone" : "parent-zone")}>
        {!isChild && !workspace && (
          <div className="row profiles">
            {state.children.map((p) => (
              <button
                key={p.id}
                onClick={() =>
                  p.id === child.id ? open("edit") : select(p.id)
                }
                aria-pressed={child.id === p.id}
              >
                <span>{p.name.slice(0, 1)}</span>
                {p.name} · {gradeName(p)}
                {p.id === child.id && (
                  <Pencil size={15} aria-label="编辑档案" />
                )}
              </button>
            ))}
            <button
              className="add"
              aria-label="添加孩子"
              onClick={() => open("new")}
            >
              <Plus />
            </button>
          </div>
        )}
        {firstProfile && !sent && (
          <section className="profile-confirm stack">
            <h2>先确认孩子的学习档案</h2>
            <p>
              {child.name} · {gradeName(child)} · 人教版语文、数学
            </p>
            <div className="row">
              <button className="primary" onClick={() => open("edit")}>
                <Pencil />
                核对并保存档案
              </button>
              <button
                className="link"
                onClick={() => {
                  sessionStorage.setItem("skip-profile-" + child.id, "yes");
                  skip(true);
                }}
              >
                稍后再说
              </button>
            </div>
          </section>
        )}
        {!isChild && sent > 0 && page === "home" && (
          <Guide child={child.id} step="sent" onClose={() => setSent(0)}>
            已发送 {sent} 项练习。孩子可用学生账号打开「今日清单」。
            <button className="link" onClick={() => open("handoff")}>
              把这台设备交给{child.name}
            </button>
          </Guide>
        )}
        {isChild ? (
          screen === "poems" ? (
            <Poems
              key={child.id}
              child={child.id}
              cloudAsr={state.features.asr}
              exit={() => navigate("home")}
            />
          ) : screen === "drill" ? (
            <Drills
              islands={state.islands ?? []}
              player={child}
              key={page}
              type={taskId}
              initialMode={chain}
              task={seq ? tasks.find((t) => t.id === seq) : undefined}
              exit={() => navigate("home")}
            />
          ) : studying?.kind === "dictation" &&
            !studying.progress.length &&
            screen === "task" &&
            (studying.written ||
              (child.grade <= 2 && keyboardTask !== taskId)) ? (
            <PaperDictation
              key={taskId}
              task={studying}
              exit={() => navigate("home")}
              keyboard={() => useKeyboardFor(taskId)}
              onChange={refreshFamily}
            />
          ) : studying ? (
            <Study
              earlyReader={child.grade <= 2}
              tutor={state.features.tutor}
              cloudAsr={state.features.asr}
              key={page}
              task={studying}
              continuous={chain === "all"}
              onCorrected={() => {
                const queued = tasks
                  .filter((t) => t.kind !== "interactive_drill")
                  .flatMap((t) =>
                    t.progress.flatMap((p, i) =>
                      needsCorrection(p) &&
                      !(t.id === taskId && i === Number(seq))
                        ? [{ task: t.id, i, at: p.at }]
                        : [],
                    ),
                  )
                  .sort((a, b) => b.at - a.at);
                navigate(
                  queued.length
                    ? "correct:" + queued[0].task + ":" + queued[0].i + ":all"
                    : "mistake",
                );
              }}
              send={action}
              correctionIndex={screen === "correct" ? Number(seq) : undefined}
              exit={() => navigate(screen === "correct" ? "mistake" : "home")}
            />
          ) : page === "mistake" ? (
            <Mistakes
              goals={goals}
              tasks={tasks}
              practice={() => start("mistake")}
            />
          ) : page === "growth" ? (
            <section className="child stack">
              <Growth
                goals={goals}
                child={child}
                revisit={(g) =>
                  action("revisit", { unit: g.unit, dictation: g.dictation })
                    .then((r) => navigate("task:" + r.id))
                    .catch(fail)
                }
              />
            </section>
          ) : (
            <ChildHome
              islands={state.islands ?? []}
              child={child}
              tasks={tasks}
              today={state.today}
              elapsed={elapsed}
              open={(id) => {
                const task = tasks.find((t) => t.id === id);
                // 跨天通关后，活跃列表会移除任务，游戏仍需保留结算画面。
                navigate(
                  task?.kind === "interactive_drill" && task.pluginType
                    ? "drill:" + task.pluginType + ":" + id
                    : "task:" + id,
                );
              }}
              pending={goals.reduce((n, g) => n + g.pending, 0)}
              due={
                goals.filter(
                  (g) =>
                    isCurrent(g, child) && g.dueNow && (g.hasNew || g.active),
                ).length
              }
              start={(kind) =>
                ["mistake", "growth", "poems"].includes(kind)
                  ? navigate(kind)
                  : ["dictation", "challenge"].includes(kind)
                    ? open(kind)
                    : start("oral")
              }
            />
          )
        ) : spaces[screen] ? (
          <main className="workspace stack">
            <div className="crumbs screen row">
              <button className="link" onClick={() => navigate(back)}>
                <ArrowLeft size={18} />
                {back === "growth"
                  ? "返回学情"
                  : back === "profile"
                    ? "返回画像"
                    : back === "library"
                      ? "返回知识库"
                      : "返回首页"}
              </button>
              <ChevronRight size={16} />
              <b>{spaces[screen]}</b>
              <span className="muted">{child.name}</span>
            </div>
            {workspace || <p role="status">回执已撤回</p>}
          </main>
        ) : page === "home" ? (
          <Parent
            key={child.id}
            child={child}
            tasks={tasks}
            state={state}
            send={action}
            open={open}
            finish={finish}
          />
        ) : page === "profile" ? (
          <div className="profile-page stack">
            <div className="line">
              <h1>孩子画像</h1>
              <button className="soft" onClick={() => navigate("family")}>
                <UserRound />
                家庭管理
              </button>
            </div>
            <Settings
              tasks={tasks}
              key={child.id}
              profile={child}
              save={async (p) => {
                try {
                  await action("profile", p);
                  finish("已保存档案");
                } catch (e) {
                  fail(e as Error);
                }
              }}
            />
          </div>
        ) : page === "family" ? (
          <FamilySettings children={state.children} add={() => open("new")} />
        ) : page === "ops" ? (
          <Ops />
        ) : page === "library" ? (
          <Knowledge
            key={child.id}
            child={child.id}
            courses={arrange(state, child)}
            open={open}
            ai={state.features.vision}
          />
        ) : (
          <section className="stack">
            <h1>{child.name}的学情</h1>
            {papers
              .filter((p) => p.pending)
              .map((p) => (
                <button
                  key={p.id}
                  className="list-row"
                  onClick={() => open("photo:" + p.id)}
                >
                  <span>
                    作业原卷 · {p.total} 题
                    <small>
                      {new Date(p.created).toLocaleDateString("zh-CN")}
                    </small>
                  </span>
                  {p.pending} 题待核对
                  <ChevronRight />
                </button>
              ))}
            <Weekly
              recitations={state.recitations}
              child={child}
              send={action}
              key={child.id}
              today={state.today}
              tasks={tasks}
              goals={goals}
              receipt={(id) => open("receipt:" + id)}
            />
            <Growth
              goals={goals}
              child={child}
              assignReview={(g) =>
                action("revisit", {
                  childId: child.id,
                  unit: g.unit,
                  dictation: g.dictation,
                })
                  .then(() => finish("已加入" + child.name + "的今日清单"))
                  .catch(fail)
              }
              receipt={(id) => open("receipt:" + id)}
            />
            {!!state.recitations.length && (
              <section className="stack poem-records">
                <h2>古诗背诵回执</h2>
                {state.recitations.slice(0, 10).map((r) => (
                  <div key={r.id} className="line">
                    <b>《{r.title}》</b>
                    <span>
                      {r.mode === "voice" ? "语音背诵" : "诗句接龙"} ·{" "}
                      {Math.round(r.accuracy * 100)}%
                    </span>
                    <small>
                      {new Date(r.createdAt).toLocaleDateString("zh-CN", {
                        timeZone: "Asia/Shanghai",
                      })}
                    </small>
                  </div>
                ))}
              </section>
            )}
            {tasks.length > 0 && <h2>练习回执</h2>}
            {!tasks.length && !state.recitations.length && (
              <p className="muted">暂无练习记录</p>
            )}
            {tasks.map((t) => (
              <button
                key={t.id}
                className="list-row"
                onClick={() => open("receipt:" + t.id)}
              >
                <span>
                  {t.title}
                  <small>
                    {t.day} ·{" "}
                    {t.origin === "free_drill" ? "自选闯关" : labels[t.kind]} ·
                    {t.kind === "print"
                      ? " 已核对 "
                      : t.written && !t.progress.length
                        ? " 已写 "
                        : " 完成 "}
                    {t.paperResolved ??
                      t.solvedCount ??
                      (t.progress.length || t.written || 0)}
                    /{t.items.length}
                  </small>
                </span>
                <b>
                  {t.kind === "print"
                    ? t.paperStatus === "graded"
                      ? "已核对"
                      : "查看纸卷"
                    : t.written && !t.progress.length
                      ? "听写核对"
                      : "首答对 " +
                        t.progress.filter((p) => p.correct).length +
                        " 题 · 订正 " +
                        t.progress.filter((p) => p.correction).length +
                        " 题"}
                </b>
                <ChevronRight />
              </button>
            ))}
            {papers
              .filter((p) => !p.pending)
              .map((p) => (
                <button
                  key={p.id}
                  className="list-row"
                  onClick={() => open("photo:" + p.id)}
                >
                  <span>
                    作业原卷 · {p.total} 题
                    <small>
                      {new Date(p.created).toLocaleDateString("zh-CN")}
                    </small>
                  </span>
                  查看原卷
                  <ChevronRight />
                </button>
              ))}
            {state.reviews
              .filter((r) => r.child === child.id)
              .map((r) => (
                <details key={r.id}>
                  <summary>
                    {r.kind === "photo" ? "作业核对" : "作文反馈"} ·{" "}
                    {new Date(r.created).toLocaleDateString()}
                  </summary>
                  <p className="whitespace-pre-wrap">{r.body}</p>
                </details>
              ))}
          </section>
        )}
        {page === "home" && (
          <button
            className="link replay-guide"
            onClick={() => {
              replayGuides(child.id, state.role);
              setSent(0);
              skip(false);
              window.scrollTo(0, 0);
              sessionStorage.removeItem("skip-profile-" + child.id);
              setMessage("已开启使用提示");
            }}
          >
            <CircleHelp size={18} />
            重新查看使用提示
          </button>
        )}
      </div>
      {isChild && ["dictation", "challenge"].includes(type) && (
        <div className="scrim">
          <div className="dialog" role="dialog" aria-modal="true">
            <button
              className="close"
              aria-label="关闭"
              onClick={() => open("")}
            >
              <X />
            </button>
            <Chinese
              lessons={state.chinese ?? []}
              dictation={type === "dictation"}
              begin={(unit, topic) => {
                open("");
                start(
                  type === "dictation" ? "dictation" : "challenge",
                  unit,
                  topic,
                );
              }}
            />
          </div>
        </div>
      )}
      {dialog && (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) open("");
          }}
        >
          <div className="dialog" role="dialog" aria-modal="true">
            <button
              className="close screen"
              aria-label="关闭"
              onClick={() => open("")}
            >
              <X />
            </button>
            {dialog}
          </div>
        </div>
      )}
      {rest && (
        <div className="scrim">
          <div className="dialog stack">
            <h2>
              <ShieldCheck />
              休息一下
            </h2>
            <p>进度已保留。看看远处，活动一下吧。</p>
            <button
              className="primary"
              onClick={() => {
                setElapsed(0);
                setRest(false);
              }}
            >
              休息好了
            </button>
          </div>
        </div>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </GuideContext.Provider>
  );
}
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <App />
  </QueryClientProvider>,
);
