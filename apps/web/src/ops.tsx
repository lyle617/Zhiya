import "./knowledge-ops.css";
import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeft,
  Check,
  CircleAlert,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  WandSparkles,
} from "lucide-react";
import { cache, client, useView } from "./api";

const admin = client.admin;
const sceneOrder = [
  "vision_grade",
  "socratic_tutor",
  "profile_reflect",
  "essay_grade",
  "variant_gen",
  "embedding",
  "asr",
] as const;

type Key = (typeof sceneOrder)[number];

const sceneMeta: Record<Key, { label: string; desc: string }> = {
  vision_grade: {
    label: "视觉批改",
    desc: "拍照作业识题、裁图与辅助核对",
  },
  socratic_tutor: {
    label: "启发辅导",
    desc: "孩子卡壳时分步点拨与错因诊断",
  },
  profile_reflect: {
    label: "画像反思",
    desc: "从练习记录提炼温和的学习观察",
  },
  essay_grade: {
    label: "作文精批",
    desc: "作文亮点、修改建议与启发提问",
  },
  variant_gen: {
    label: "变式出题",
    desc: "围绕错因和兴趣生成同类巩固题",
  },
  embedding: {
    label: "语义向量",
    desc: "课本资料与我家资料的语义检索",
  },
  asr: {
    label: "语音识别",
    desc: "生字听写与古诗背诵的语音转文字",
  },
};

type RouteData = {
  provider_type: string;
  model_id: string;
  base_url: string;
  timeout_ms: number;
  thinking_budget: string;
  fallback_model: string;
  verifier_model: string;
  configured: boolean;
  encrypted: boolean;
  key_count?: number;
};

type Feedback = {
  kind: "success" | "error";
  text: string;
  at: string;
  retry?: () => void;
};

type ActiveAction =
  | ""
  | "save_route"
  | "test_route"
  | "reindex"
  | "save_limits"
  | "snapshot";

function nowLabel() {
  return new Date().toLocaleTimeString("zh-CN", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

async function readError(response: Response, fallback: string) {
  try {
    const body = await response.json();
    if (typeof body?.error === "string" && body.error.trim())
      return body.error.trim();
  } catch {
    /* ignore non-JSON error body */
  }
  return fallback;
}

function sceneStatus(
  loading: boolean,
  error: boolean,
  data?: RouteData,
): { text: string; tone: "sage" | "blue" | "amber" | "danger" } {
  if (error) return { text: "读取失败", tone: "danger" };
  if (loading && !data) return { text: "读取中…", tone: "blue" };
  if (data?.encrypted) return { text: "已加密", tone: "sage" };
  if (data?.configured) return { text: "环境配置", tone: "blue" };
  return { text: "缺密钥", tone: "amber" };
}

export function Ops() {
  const [taskKey, setTaskKey] = useState<Key>("vision_grade");
  const [activeAction, setActiveAction] = useState<ActiveAction>("");
  const [routeFeedback, setRouteFeedback] = useState<Feedback | null>(null);
  const [limitsFeedback, setLimitsFeedback] = useState<Feedback | null>(null);
  const [snapshotFeedback, setSnapshotFeedback] = useState<Feedback | null>(
    null,
  );
  const [callsInput, setCallsInput] = useState<string>("");
  const [tokensInput, setTokensInput] = useState<string>("");
  const [limitsEdited, setLimitsEdited] = useState(false);
  const { navigate } = useView();
  const endpoint = admin["ai-routes"][":taskKey"];

  const stats = useQuery({
    queryKey: ["telemetry"],
    queryFn: async () => {
      const r = await admin.telemetry.$get();
      if (!r.ok) throw Error(await readError(r, "读取今日统计失败"));
      return r.json();
    },
    refetchInterval: 5000,
  });

  const routeQueries = useQueries({
    queries: sceneOrder.map((key) => ({
      queryKey: ["route", key],
      queryFn: async () => {
        const r = await endpoint.$get({ param: { taskKey: key } });
        if (!r.ok) throw Error(await readError(r, "读取模型配置失败"));
        return (await r.json()) as RouteData;
      },
    })),
  });

  const currentIndex = sceneOrder.indexOf(taskKey);
  const route = routeQueries[currentIndex];
  const data = route?.data;
  const today = stats.data;
  const busy = activeAction !== "";

  useEffect(() => {
    if (today && !limitsEdited) {
      setCallsInput(String(today.limits.calls));
      setTokensInput(String(today.limits.tokens));
    }
  }, [today, limitsEdited]);

  const readyCount = routeQueries.filter((q) => q.data?.configured).length;
  const missingCount = routeQueries.filter(
    (q) => q.data && !q.data.configured,
  ).length;

  async function runAction(
    action: Exclude<ActiveAction, "">,
    setFeedback: (f: Feedback | null) => void,
    fn: () => Promise<string>,
    retryFn: () => void,
  ) {
    setActiveAction(action);
    setFeedback(null);
    try {
      const text = await fn();
      setFeedback({ kind: "success", text, at: nowLabel() });
      await stats.refetch();
    } catch (e) {
      setFeedback({
        kind: "error",
        text: (e as Error).message,
        at: nowLabel(),
        retry: retryFn,
      });
    } finally {
      setActiveAction("");
    }
  }

  function exportSnapshot() {
    void runAction(
      "snapshot",
      setSnapshotFeedback,
      async () => {
        const response = await admin.backup.snapshot.$post();
        if (!response.ok)
          throw Error(await readError(response, "生成加密快照失败，请重试。"));
        const blob = await response.blob();
        const checksum = response.headers.get("X-SHA256");
        if (!checksum || !/^[a-f0-9]{64}$/i.test(checksum))
          throw Error("快照校验码缺失或无效，请重新导出。");
        const subtle = globalThis.crypto?.subtle;
        if (subtle) {
          const actual = Array.from(
            new Uint8Array(
              await subtle.digest("SHA-256", await blob.arrayBuffer()),
            ),
            (v) => v.toString(16).padStart(2, "0"),
          ).join("");
          if (actual !== checksum.toLowerCase())
            throw Error("快照校验不通过，请重试导出。");
        }
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "zhiya-family-" + checksum + ".zbak";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        return subtle
          ? "快照已校验并下载，SHA-256 " + checksum.slice(0, 16) + "…"
          : "快照已下载（当前为 HTTP 环境，已跳过浏览器端二次哈希校验）";
      },
      exportSnapshot,
    );
  }

  function saveLimits(calls: number, tokens: number) {
    void runAction(
      "save_limits",
      setLimitsFeedback,
      async () => {
        const response = await admin.telemetry.$put({
          json: { calls, tokens },
        });
        if (!response.ok)
          throw Error(await readError(response, "更新每日额度失败，请重试。"));
        setLimitsEdited(false);
        return "每日额度已保存";
      },
      () => saveLimits(calls, tokens),
    );
  }

  const limitsDirty =
    !!today &&
    (callsInput !== String(today.limits.calls) ||
      tokensInput !== String(today.limits.tokens));

  return (
    <main className="stack">
      <div className="line">
        <h1>运维台</h1>
        <button
          type="button"
          className="soft"
          onClick={() => navigate("family")}
        >
          <ArrowLeft />
          返回家庭管理
        </button>
      </div>

      {today && !today.hasMasterSecret && (
        <div className="ops-banner warning" role="status">
          <ShieldAlert size={20} />
          <div className="ops-banner-body">
            <strong>未检测到主密钥（MASTER_SECRET）</strong>
            <p>
              缺少主密钥时，无法在运维台加密保存模型 API Key
              或导出加密快照。通过环境变量配置的模型、今日用量和每日额度不受影响；如需在页面保存密钥，请在服务端配置{" "}
              <code>MASTER_SECRET</code> 后重启。
            </p>
          </div>
        </div>
      )}

      <section className="sheet stack">
        <div className="line">
          <h2>今日模型用量</h2>
          <button
            type="button"
            disabled={busy || !today?.hasMasterSecret}
            className="soft"
            title={
              today && !today.hasMasterSecret
                ? "请先配置服务端 MASTER_SECRET"
                : undefined
            }
            onClick={exportSnapshot}
          >
            <Download />
            {activeAction === "snapshot" ? "正在导出…" : "加密快照"}
          </button>
        </div>

        {stats.isLoading && !today && (
          <p className="muted" role="status">
            正在读取今日模型用量…
          </p>
        )}

        {stats.isError && (
          <div className="ops-banner danger" role="alert">
            <CircleAlert size={20} />
            <div className="ops-banner-body">
              <strong>统计数据加载失败</strong>
              <p>{stats.error.message}</p>
            </div>
            <button
              type="button"
              className="soft"
              onClick={() => void stats.refetch()}
            >
              <RotateCcw size={16} />
              重试
            </button>
          </div>
        )}

        {snapshotFeedback && (
          <div
            className={
              "ops-banner " +
              (snapshotFeedback.kind === "error" ? "danger" : "success")
            }
            role={snapshotFeedback.kind === "error" ? "alert" : "status"}
          >
            <div className="ops-banner-body">
              <p>
                {snapshotFeedback.text}
                <span className="ops-feedback-time">{snapshotFeedback.at}</span>
              </p>
            </div>
            {snapshotFeedback.retry && (
              <button
                type="button"
                className="soft"
                disabled={busy}
                onClick={snapshotFeedback.retry}
              >
                <RotateCcw size={16} />
                重试
              </button>
            )}
          </div>
        )}

        {today && (
          <>
            <dl className="kpis">
              <div>
                <dt>调用次数</dt>
                <dd>{today.calls}</dd>
              </div>
              <div>
                <dt>Token 用量</dt>
                <dd>{today.tokens.toLocaleString()}</dd>
              </div>
              <div>
                <dt>拦截率</dt>
                <dd>
                  {today.calls
                    ? Math.round((today.blocked * 100) / today.calls)
                    : 0}
                  %
                </dd>
              </div>
              <div>
                <dt>累计沙盒纠偏</dt>
                <dd>{today.sandboxCorrections}</dd>
              </div>
            </dl>
            <table className="usage">
              <caption className="sr-only">今日模型用量明细</caption>
              <thead>
                <tr>
                  <th>场景</th>
                  <th>模型</th>
                  <th>次数</th>
                  <th>平均耗时</th>
                </tr>
              </thead>
              <tbody>
                {today.rows.map((r) => (
                  <tr key={r.task + r.model}>
                    <th scope="row">
                      {sceneMeta[r.task as Key]?.label ?? r.task}
                    </th>
                    <td>{r.model}</td>
                    <td>{r.calls}</td>
                    <td>{r.latency} ms</td>
                  </tr>
                ))}
                {!today.rows.length && (
                  <tr>
                    <td colSpan={4}>今日暂无调用</td>
                  </tr>
                )}
              </tbody>
            </table>
            <form
              className="ops-limits-form"
              onSubmit={(e) => {
                e.preventDefault();
                saveLimits(Number(callsInput), Number(tokensInput));
              }}
            >
              <label>
                每日调用上限
                <input
                  name="calls"
                  type="number"
                  min="0"
                  required
                  value={callsInput}
                  onChange={(e) => {
                    setCallsInput(e.target.value);
                    setLimitsEdited(true);
                    setLimitsFeedback(null);
                  }}
                />
              </label>
              <label>
                每日 Token 上限
                <input
                  name="tokens"
                  type="number"
                  min="0"
                  required
                  value={tokensInput}
                  onChange={(e) => {
                    setTokensInput(e.target.value);
                    setLimitsEdited(true);
                    setLimitsFeedback(null);
                  }}
                />
              </label>
              <button
                className="soft"
                disabled={busy || (!limitsDirty && limitsFeedback?.kind !== "error")}
              >
                {activeAction === "save_limits" ? "正在保存…" : "保存额度"}
              </button>
              <small className="muted">0 表示不限</small>
            </form>
            {limitsFeedback && (
              <div
                className={
                  "ops-banner " +
                  (limitsFeedback.kind === "error" ? "danger" : "success")
                }
                role={limitsFeedback.kind === "error" ? "alert" : "status"}
              >
                <div className="ops-banner-body">
                  <p>
                    {limitsFeedback.text}
                    <span className="ops-feedback-time">{limitsFeedback.at}</span>
                  </p>
                </div>
                {limitsFeedback.retry && (
                  <button
                    type="button"
                    className="soft"
                    disabled={busy}
                    onClick={limitsFeedback.retry}
                  >
                    <RotateCcw size={16} />
                    重试
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="sheet stack">
        <div className="line">
          <div>
            <h2>
              <KeyRound size={20} />
              模型路由配置
            </h2>
            <p className="muted">
              已就绪 {readyCount} / {sceneOrder.length} 个场景
              {missingCount > 0 ? ` · ${missingCount} 个场景尚未配置密钥` : ""}
            </p>
          </div>
          <label className="sr-only" htmlFor="ops-scene-select">
            模型场景
          </label>
          <select
            id="ops-scene-select"
            disabled={busy}
            value={taskKey}
            onChange={(e) => {
              setTaskKey(e.target.value as Key);
              setRouteFeedback(null);
            }}
          >
            {sceneOrder.map((key) => (
              <option key={key} value={key}>
                {sceneMeta[key].label}
              </option>
            ))}
          </select>
        </div>

        <div className="ops-scenes" role="group" aria-label="模型场景列表">
          {sceneOrder.map((key, idx) => {
            const q = routeQueries[idx];
            const badge = sceneStatus(q.isLoading, q.isError, q.data);
            return (
              <button
                type="button"
                key={key}
                className="ops-scene-btn"
                disabled={busy}
                aria-pressed={taskKey === key}
                onClick={() => {
                  setTaskKey(key);
                  setRouteFeedback(null);
                }}
              >
                <span className="ops-scene-top">
                  <span className="ops-scene-name">{sceneMeta[key].label}</span>
                  <span className={"kb-badge " + badge.tone}>{badge.text}</span>
                </span>
                <span className="ops-scene-sub">
                  {q.data?.model_id || sceneMeta[key].desc}
                </span>
              </button>
            );
          })}
        </div>

        {route?.isLoading && !data && (
          <p className="muted" role="status">
            正在读取「{sceneMeta[taskKey].label}」配置…
          </p>
        )}

        {route?.isError && (
          <div className="ops-banner danger" role="alert">
            <CircleAlert size={20} />
            <div className="ops-banner-body">
              <strong>「{sceneMeta[taskKey].label}」配置读取失败</strong>
              <p>{route.error.message}</p>
            </div>
            <button
              type="button"
              className="soft"
              onClick={() => void route.refetch()}
            >
              <RotateCcw size={16} />
              重新读取
            </button>
          </div>
        )}

        {data && (
          <RouteEditor
            key={taskKey}
            taskKey={taskKey}
            data={data}
            hasMasterSecret={today?.hasMasterSecret}
            seedIndex={today?.seedIndex}
            familyIndex={today?.index}
            busy={busy}
            activeAction={activeAction}
            feedback={routeFeedback}
            onClearFeedback={() => setRouteFeedback(null)}
            onSave={(payload, clearKey) => {
              const execute = () => {
                void runAction(
                  "save_route",
                  setRouteFeedback,
                  async () => {
                    const response = await endpoint.$put({
                      param: { taskKey },
                      json: payload,
                    });
                    if (!response.ok) {
                      throw Error(
                        await readError(
                          response,
                          "保存失败，请检查密钥、模型 ID 和服务地址。",
                        ),
                      );
                    }
                    clearKey();
                    await route.refetch();
                    await cache.invalidateQueries({ queryKey: ["family"] });
                    return "「" + sceneMeta[taskKey].label + "」设置已加密保存";
                  },
                  execute,
                );
              };
              execute();
            }}
            onTest={() => {
              const execute = () => {
                void runAction(
                  "test_route",
                  setRouteFeedback,
                  async () => {
                    const r = await admin["ai-routes"].test.$post({
                      json: { taskKey },
                    });
                    if (!r.ok) {
                      throw Error(
                        await readError(
                          r,
                          "连通性测试失败，请检查模型、密钥和今日额度。",
                        ),
                      );
                    }
                    const result = await r.json();
                    return (
                      (taskKey === "embedding"
                        ? "连通正常 · 768 维 · "
                        : "连通正常 · ") +
                      result.latency_ms +
                      " ms"
                    );
                  },
                  execute,
                );
              };
              execute();
            }}
            onReindex={() => {
              const execute = () => {
                void runAction(
                  "reindex",
                  setRouteFeedback,
                  async () => {
                    const response = await admin.kb.reindex.$post();
                    if (!response.ok) {
                      throw Error(
                        await readError(
                          response,
                          "重建失败，请检查已保存的向量路由和今日额度。原索引已保留。",
                        ),
                      );
                    }
                    const result = await response.json();
                    await cache.invalidateQueries({ queryKey: ["kb"] });
                    return (
                      "我家资料索引已重建 · " +
                      result.model +
                      " · " +
                      result.count +
                      " 条"
                    );
                  },
                  execute,
                );
              };
              execute();
            }}
          />
        )}
      </section>
    </main>
  );
}

type RoutePayload = {
  provider_type: "custom" | "openai-compatible" | "openai";
  model_id: string;
  base_url: string;
  thinking_budget: "off" | "low" | "medium" | "high";
  timeout_ms: number;
  api_key?: string;
  fallback_model: string;
  verifier_model?: string;
};

function RouteEditor({
  taskKey,
  data,
  hasMasterSecret,
  seedIndex,
  familyIndex,
  busy,
  activeAction,
  feedback,
  onClearFeedback,
  onSave,
  onTest,
  onReindex,
}: {
  taskKey: Key;
  data: RouteData;
  hasMasterSecret?: boolean;
  seedIndex?: { embedding_model: string; embedding_dims: number };
  familyIndex?: {
    embedding_model: string;
    embedding_dims: number;
    expected: string;
  };
  busy: boolean;
  activeAction: ActiveAction;
  feedback: Feedback | null;
  onClearFeedback: () => void;
  onSave: (payload: RoutePayload, clearKey: () => void) => void;
  onTest: () => void;
  onReindex: () => void;
}) {
  const [provider, setProvider] = useState(data.provider_type);
  const [baseUrl, setBaseUrl] = useState(data.base_url);
  const [modelId, setModelId] = useState(data.model_id);
  const [fallbackModel, setFallbackModel] = useState(data.fallback_model);
  const [verifierModel, setVerifierModel] = useState(data.verifier_model);
  const [thinking, setThinking] = useState(data.thinking_budget);
  const [timeoutMs, setTimeoutMs] = useState(String(data.timeout_ms));
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [presetHint, setPresetHint] = useState("");
  const [clientError, setClientError] = useState("");
  const keyInputRef = useRef<HTMLInputElement>(null);

  const dirty =
    provider !== data.provider_type ||
    baseUrl !== data.base_url ||
    modelId !== data.model_id ||
    fallbackModel !== data.fallback_model ||
    (taskKey === "vision_grade" && verifierModel !== data.verifier_model) ||
    thinking !== data.thinking_budget ||
    timeoutMs !== String(data.timeout_ms) ||
    apiKey.length > 0;

  // Keep form synced when server refreshes clean state (e.g. after save).
  const dataKey = JSON.stringify([
    data.provider_type,
    data.base_url,
    data.model_id,
    data.fallback_model,
    data.verifier_model,
    data.thinking_budget,
    data.timeout_ms,
    data.encrypted,
    data.configured,
  ]);
  const prevDataKeyRef = useRef(dataKey);
  useEffect(() => {
    if (prevDataKeyRef.current !== dataKey) {
      prevDataKeyRef.current = dataKey;
      setProvider(data.provider_type);
      setBaseUrl(data.base_url);
      setModelId(data.model_id);
      setFallbackModel(data.fallback_model);
      setVerifierModel(data.verifier_model);
      setThinking(data.thinking_budget);
      setTimeoutMs(String(data.timeout_ms));
      setApiKey("");
      setPresetHint("");
      setClientError("");
    }
  }, [dataKey, data]);

  const baseChanged = data.encrypted && baseUrl.trim() !== data.base_url;
  const keyRequiredToSave = !data.encrypted || baseChanged;
  const needsReindex =
    !!familyIndex &&
    (familyIndex.embedding_dims !== 768 ||
      familyIndex.embedding_model !== familyIndex.expected);

  function resetForm() {
    setProvider(data.provider_type);
    setBaseUrl(data.base_url);
    setModelId(data.model_id);
    setFallbackModel(data.fallback_model);
    setVerifierModel(data.verifier_model);
    setThinking(data.thinking_budget);
    setTimeoutMs(String(data.timeout_ms));
    setApiKey("");
    setPresetHint("");
    setClientError("");
    onClearFeedback();
  }

  function applyPreset(nextBase: string, nextModel: string, label: string) {
    setBaseUrl(nextBase);
    setModelId(nextModel);
    setApiKey("");
    setClientError("");
    setPresetHint(`已填入「${label}」默认地址与模型，请补充 API Key 后保存。`);
    onClearFeedback();
    window.requestAnimationFrame(() => keyInputRef.current?.focus());
  }

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        setClientError("");
        if (hasMasterSecret === false) {
          setClientError("未检测到 MASTER_SECRET，暂时无法加密保存密钥。");
          return;
        }
        if (keyRequiredToSave && !apiKey.trim()) {
          setClientError(
            baseChanged
              ? "服务地址已更换，保存前请填写新地址对应的 API Key。"
              : "首次在运维台保存该场景时，请填写 API Key。",
          );
          keyInputRef.current?.focus();
          return;
        }
        onSave(
          {
            provider_type: provider as
              | "custom"
              | "openai-compatible"
              | "openai",
            model_id: modelId.trim(),
            base_url: baseUrl.trim(),
            thinking_budget: (thinking || "off") as
              | "off"
              | "low"
              | "medium"
              | "high",
            timeout_ms: Number(timeoutMs),
            api_key: apiKey.trim() || undefined,
            fallback_model: fallbackModel.trim(),
            verifier_model:
              taskKey === "vision_grade" ? verifierModel.trim() : undefined,
          },
          () => {
            setApiKey("");
            setPresetHint("");
          },
        );
      }}
    >
      <div className="line">
        <div>
          <h3>{sceneMeta[taskKey].label}</h3>
          <p className="muted">{sceneMeta[taskKey].desc}</p>
        </div>
        <div className="row">
          {data.encrypted ? (
            <span className="kb-badge sage">已加密保存</span>
          ) : data.configured ? (
            <span className="kb-badge blue">当前使用环境变量</span>
          ) : (
            <span className="kb-badge amber">尚未配置密钥</span>
          )}
          {activeAction === "save_route" ? (
            <span className="kb-badge blue">保存中…</span>
          ) : feedback?.kind === "error" ? (
            <span className="kb-badge danger">操作失败 · 可重试</span>
          ) : dirty ? (
            <span className="kb-badge amber">有未保存修改</span>
          ) : data.configured ? (
            <span className="kb-badge sage">
              <Check size={13} />
              已生效
            </span>
          ) : null}
        </div>
      </div>

      {!data.configured && (
        <div className="ops-banner info" role="status">
          <KeyRound size={18} />
          <div className="ops-banner-body">
            <p>
              该场景尚未配置 API Key，对应功能会自动降级为本地或手动模式。填写服务地址、模型
              ID 和 API Key 并保存后即可启用。
            </p>
          </div>
        </div>
      )}

      {(taskKey === "embedding" || taskKey === "asr") && (
        <div className="stack">
          <div className="row">
            <button
              type="button"
              className="soft"
              disabled={busy}
              onClick={() => {
                if (taskKey === "asr") {
                  applyPreset(
                    "https://api.siliconflow.cn/v1",
                    "FunAudioLLM/SenseVoiceSmall",
                    "硅基流动免费配置",
                  );
                } else {
                  applyPreset(
                    "https://generativelanguage.googleapis.com/v1beta/openai/",
                    "gemini-embedding-2",
                    "Google 默认配置",
                  );
                }
              }}
            >
              <WandSparkles />
              {taskKey === "asr"
                ? "填入硅基流动免费默认配置"
                : "填入 Google 默认配置"}
            </button>
            {taskKey === "asr" && (
              <button
                type="button"
                className="soft"
                disabled={busy}
                onClick={() =>
                  applyPreset(
                    "https://api.groq.com/openai/v1",
                    "whisper-large-v3-turbo",
                    "Groq 免费配置",
                  )
                }
              >
                <WandSparkles />
                填入 Groq 免费配置
              </button>
            )}
          </div>
          {presetHint && (
            <p className="ops-field-hint warn" role="status">
              {presetHint}
            </p>
          )}
          {taskKey === "embedding" && seedIndex && familyIndex && (
            <div className="ops-index-box min-w-0 break-all">
              <span>
                课本种子库 · {seedIndex.embedding_model} ·{" "}
                {seedIndex.embedding_dims} 维
              </span>
              <span className="row">
                <span>
                  我家资料库 · {familyIndex.embedding_model} ·{" "}
                  {familyIndex.embedding_dims} 维
                </span>
                {needsReindex && (
                  <span className="kb-badge amber">模型或维度变化 · 建议重建</span>
                )}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="ops-grid">
        <label>
          服务商
          <select
            name="provider"
            disabled={busy}
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              setClientError("");
            }}
          >
            <option value="openai-compatible">OpenAI 兼容</option>
            <option value="openai">OpenAI</option>
            <option value="custom">自定义兼容端点</option>
          </select>
        </label>
        <label>
          服务地址
          <input
            required
            type="url"
            name="base"
            disabled={busy}
            value={baseUrl}
            placeholder="https://api.example.com/v1"
            onChange={(e) => {
              setBaseUrl(e.target.value);
              setClientError("");
            }}
          />
        </label>
        <label>
          模型 ID
          <input
            required
            name="model"
            disabled={busy}
            value={modelId}
            placeholder="例如 gpt-4o-mini / gemini-2.5-flash"
            onChange={(e) => {
              setModelId(e.target.value);
              setClientError("");
            }}
          />
        </label>
        {taskKey !== "embedding" && taskKey !== "asr" && (
          <label>
            备用模型
            <input
              name="backup"
              disabled={busy}
              value={fallbackModel}
              placeholder="可选，主模型失败时自动切换"
              onChange={(e) => setFallbackModel(e.target.value)}
            />
          </label>
        )}
        {taskKey === "vision_grade" && (
          <label>
            独立复核模型 ID
            <input
              name="verifier"
              disabled={busy}
              value={verifierModel}
              placeholder="可选，同一服务地址"
              onChange={(e) => setVerifierModel(e.target.value)}
            />
          </label>
        )}
        {taskKey !== "embedding" && taskKey !== "asr" && (
          <label>
            思考预算
            <select
              name="thinking"
              disabled={busy}
              value={thinking}
              onChange={(e) => setThinking(e.target.value)}
            >
              {["off", "low", "medium", "high"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          超时（毫秒）
          <input
            type="number"
            name="timeout"
            disabled={busy}
            value={timeoutMs}
            min="500"
            max="120000"
            required
            onChange={(e) => setTimeoutMs(e.target.value)}
          />
        </label>
        <div>
          <label htmlFor="ops-api-key">
            {taskKey === "embedding"
              ? "向量密钥 · 已配置 " +
                (data.key_count ?? 0) +
                " 把（多把用逗号分隔）"
              : "API Key"}
            {keyRequiredToSave ? "（保存必填）" : "（留空保留原密钥）"}
          </label>
          <div className="ops-key-field">
            <input
              id="ops-api-key"
              ref={keyInputRef}
              type={showKey ? "text" : "password"}
              name="key"
              disabled={busy}
              value={apiKey}
              autoComplete="new-password"
              placeholder={
                baseChanged
                  ? "更换地址后需重新输入 API Key"
                  : data.encrypted
                    ? taskKey === "embedding"
                      ? "留空保留，填写后替换全部"
                      : "已加密，留空保留"
                    : data.configured
                      ? "当前使用环境配置，保存请重新填写"
                      : "请输入 API Key"
              }
              onChange={(e) => {
                setApiKey(e.target.value);
                setClientError("");
              }}
            />
            <button
              type="button"
              className="ops-key-toggle"
              aria-label={showKey ? "隐藏密钥" : "显示密钥"}
              aria-pressed={showKey}
              onClick={() => setShowKey((v) => !v)}
            >
              {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          <span className={"ops-field-hint" + (baseChanged ? " warn" : "")}>
            {baseChanged
              ? "服务地址已变更，保存时必须重新填写新地址对应的 API Key。"
              : data.encrypted
                ? "密钥已在服务端加密存储；留空将沿用原密钥，填入新值将覆盖。"
                : data.configured
                  ? "当前沿用环境变量；首次在运维台保存需重新填写 API Key。"
                  : "填写后将通过服务端 MASTER_SECRET 加密保存。"}
          </span>
        </div>
      </div>

      {clientError && (
        <div className="ops-banner danger" role="alert">
          <CircleAlert size={18} />
          <div className="ops-banner-body">
            <p>{clientError}</p>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={
            "ops-banner " + (feedback.kind === "error" ? "danger" : "success")
          }
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          {feedback.kind === "error" ? (
            <CircleAlert size={18} />
          ) : (
            <Check size={18} />
          )}
          <div className="ops-banner-body">
            <p>
              {feedback.text}
              <span className="ops-feedback-time">{feedback.at}</span>
            </p>
          </div>
          {feedback.retry && (
            <button
              type="button"
              className="soft"
              disabled={busy}
              onClick={feedback.retry}
            >
              <RotateCcw size={16} />
              重试
            </button>
          )}
        </div>
      )}

      <div className="row">
        <button
          disabled={busy || !hasMasterSecret}
          className="primary"
          title={
            hasMasterSecret === false
              ? "请先配置服务端 MASTER_SECRET"
              : undefined
          }
        >
          <Save />
          {activeAction === "save_route" ? "正在保存…" : "保存路由"}
        </button>
        {dirty && (
          <button
            type="button"
            className="soft"
            disabled={busy}
            onClick={resetForm}
          >
            <RotateCcw size={16} />
            还原修改
          </button>
        )}
        <button
          className="soft"
          disabled={!data.configured || busy}
          type="button"
          title={!data.configured ? "请先保存模型与密钥后再测试" : undefined}
          onClick={onTest}
        >
          <Activity />
          {activeAction === "test_route" ? "正在测试…" : "测试已保存的路由"}
        </button>
        {taskKey === "embedding" && (
          <button
            type="button"
            className="soft"
            disabled={busy}
            onClick={onReindex}
          >
            <RefreshCw />
            {activeAction === "reindex" ? "正在重建…" : "重建我家资料索引"}
          </button>
        )}
      </div>

      {hasMasterSecret === false && (
        <p className="ops-field-hint warn">
          「保存路由」已禁用：服务端尚未设置 MASTER_SECRET，无法加密保存密钥。
        </p>
      )}
      {dirty && data.configured && (
        <p className="ops-field-hint">
          提示：当前表单有未保存修改；「测试已保存的路由」会按上次已保存的配置发起测试。
        </p>
      )}
    </form>
  );
}
