import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Save, Download, Activity } from "lucide-react";
import { client, cache, useView } from "./api";
const admin = client.admin;
const names = {
  vision_grade: "视觉批改",
  socratic_tutor: "启发辅导",
  profile_reflect: "画像反思",
  essay_grade: "作文精批",
  variant_gen: "变式出题",
};
type Key = keyof typeof names;
export function Ops() {
  const [taskKey, select] = useState<Key>("vision_grade");
  const [message, note] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const { navigate } = useView();
  const endpoint = admin["ai-routes"][":taskKey"];
  const stats = useQuery({
    queryKey: ["telemetry"],
    queryFn: async () => {
      const r = await admin.telemetry.$get();
      if (!r.ok) throw Error("读取统计失败");
      return r.json();
    },
    refetchInterval: 5000,
  });
  const route = useQuery({
    queryKey: ["route", taskKey],
    queryFn: async () => {
      const r = await endpoint.$get({ param: { taskKey } });
      if (!r.ok) throw Error("读取配置失败");
      return r.json();
    },
  });
  const data = route.data,
    today = stats.data;
  async function run(fn: () => Promise<string>) {
    wait(true);
    fail("");
    note("");
    try {
      note(await fn());
      await stats.refetch();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <main className="stack">
      <div className="line">
        <h1>运维台</h1>
        <button className="soft" onClick={() => navigate("profile")}>
          <ArrowLeft />
          返回画像
        </button>
      </div>
      {today && (
        <section className="stack">
          <div className="line">
            <h2>今日模型用量</h2>
            <button
              disabled={busy || !today.hasMasterSecret}
              className="soft"
              onClick={() =>
                run(async () => {
                  const response = await admin.backup.snapshot.$post();
                  if (!response.ok) throw Error("生成快照失败");
                  const blob = await response.blob();
                  const checksum = Array.from(
                    new Uint8Array(
                      await crypto.subtle.digest(
                        "SHA-256",
                        await blob.arrayBuffer(),
                      ),
                    ),
                    (v) => v.toString(16).padStart(2, "0"),
                  ).join("");
                  if (checksum !== response.headers.get("X-SHA256"))
                    throw Error("快照校验不通过");
                  const link = document.createElement("a");
                  link.href = URL.createObjectURL(blob);
                  link.download = "zhiya-family-" + checksum + ".zbak";
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
                  return "快照已校验，SHA-256 " + checksum;
                })
              }
            >
              <Download />
              加密快照
            </button>
          </div>
          <div className="row">
            <span>{today.calls} 次调用</span>
            <span>{today.tokens} Token</span>
            <span>
              拦截率{" "}
              {today.calls
                ? Math.round((today.blocked * 100) / today.calls)
                : 0}
              %
            </span>
            <span>沙盒纠偏累计 {today.sandboxCorrections} 次</span>
          </div>
          {today.rows.map((r) => (
            <p className="muted" key={r.task + r.model}>
              {names[r.task as Key]} · {r.model} · {r.calls} 次 · 平均{" "}
              {r.latency} ms
            </p>
          ))}
          {!today.hasMasterSecret && (
            <p className="tip">
              设置 MASTER_SECRET 后可加密保存密钥和下载快照。
            </p>
          )}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void run(async () => {
                const response = await admin.telemetry.$put({
                  json: {
                    calls: Number(f.get("calls")),
                    tokens: Number(f.get("tokens")),
                  },
                });
                if (!response.ok) throw Error("更新额度失败");
                return "已保存每日额度";
              });
            }}
          >
            <label>
              每日调用上限
              <input
                name="calls"
                type="number"
                min="0"
                required
                defaultValue={today.limits.calls}
              />
            </label>
            <label>
              每日 Token 上限
              <input
                name="tokens"
                type="number"
                min="0"
                required
                defaultValue={today.limits.tokens}
              />
            </label>
            <button className="soft" disabled={busy}>
              保存额度
            </button>
            <small>0 表示不限</small>
          </form>
        </section>
      )}
      <label>
        模型场景
        <select
          disabled={busy}
          value={taskKey}
          onChange={(e) => {
            select(e.target.value as Key);
            note("");
            fail("");
          }}
        >
          {Object.entries(names).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {data && (
        <form
          className="stack"
          key={taskKey}
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            const value = (s: string) => String(f.get(s) || "");
            void run(async () => {
              const response = await endpoint.$put({
                param: { taskKey },
                json: {
                  provider_type: value("provider") as
                    "custom" | "openai-compatible" | "openai",
                  model_id: value("model"),
                  base_url: value("base"),
                  thinking_budget: value("thinking") as
                    "off" | "low" | "medium" | "high",
                  timeout_ms: Number(f.get("timeout")),
                  api_key: value("key") || undefined,
                  fallback_model: value("backup"),
                },
              });
              if (!response.ok) throw Error("请检查密钥、模型和服务地址。");
              const secret = form.elements.namedItem("key") as HTMLInputElement;
              secret.value = "";
              await route.refetch();
              await cache.invalidateQueries({ queryKey: ["family"] });
              return "模型设置已加密保存";
            });
          }}
        >
          <div className="ops-grid">
            <label>
              服务商
              <select name="provider" defaultValue={data.provider_type}>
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
                defaultValue={data.base_url}
              />
            </label>
            <label>
              模型 ID
              <input required name="model" defaultValue={data.model_id} />
            </label>
            <label>
              备用模型
              <input name="backup" defaultValue={data.fallback_model} />
            </label>
            <label>
              思考预算
              <select name="thinking" defaultValue={data.thinking_budget}>
                {["off", "low", "medium", "high"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              超时（毫秒）
              <input
                type="number"
                name="timeout"
                defaultValue={data.timeout_ms}
                min="500"
                max="120000"
                required
              />
            </label>
            <label>
              API Key
              <input
                type="password"
                name="key"
                autoComplete="new-password"
                placeholder={
                  data.encrypted
                    ? "已加密，留空保留"
                    : data.configured
                      ? "当前使用环境配置"
                      : "未配置"
                }
              />
            </label>
          </div>
          <div className="row">
            <button
              disabled={busy || !today?.hasMasterSecret}
              className="primary"
            >
              <Save />
              保存路由
            </button>
            <button
              className="soft"
              disabled={!data.configured || busy}
              type="button"
              onClick={() =>
                run(async () => {
                  const r = await admin["ai-routes"].test.$post({
                    json: { taskKey },
                  });
                  if (!r.ok)
                    throw Error("连通性测试失败，请检查模型、密钥和今日额度。");
                  return "连接成功 · " + (await r.json()).latency_ms + " ms";
                })
              }
            >
              <Activity />
              测试已保存的路由
            </button>
          </div>
        </form>
      )}
      {message && <p role="status">{message}</p>}
      {(error || stats.error || route.error) && (
        <p role="alert">
          {error || stats.error?.message || route.error?.message}
        </p>
      )}
    </main>
  );
}
