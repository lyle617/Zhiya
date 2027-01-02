import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Settings, UserRound, Plus } from "lucide-react";
import { client, send, gradeName, useView, type Profile } from "./api";

export function FamilySettings({
  children,
  add,
}: {
  children: Profile[];
  add: () => void;
}) {
  const { navigate, select } = useView();
  const logins = useQuery({
    queryKey: ["student-logins"],
    queryFn: async () => {
      const response = await client.studentLogins.$get();
      if (!response.ok) throw Error("读取失败");
      return response.json();
    },
  });
  return (
    <section className="stack">
      <div className="line">
        <button className="link" onClick={() => navigate("profile")}>
          <ArrowLeft />
          返回画像
        </button>
        <button className="soft" onClick={add}>
          <Plus />
          添加孩子
        </button>
      </div>
      <h1>家庭管理</h1>
      {logins.isPending && <p role="status">正在加载…</p>}
      {logins.isError && (
        <button className="soft" onClick={() => void logins.refetch()}>
          重新读取账号
        </button>
      )}
      {logins.data &&
        children.map((child) => {
          const primary = child.id === logins.data.primary;
          const username = primary
            ? "lyy"
            : logins.data.logins.find((l) => l.child === child.id)?.username;
          return (
            <section className="sheet stack" key={child.id}>
              <div className="line">
                <h2>
                  {child.name} · {gradeName(child)}
                </h2>
                <button
                  className="link"
                  onClick={() => {
                    select(child.id);
                    navigate("profile");
                  }}
                >
                  <UserRound />
                  查看档案
                </button>
              </div>
              <p>
                {username ? "独立学生账号 " + username : "可由家长切换到孩子端"}
              </p>
              {!primary && (
                <StudentLogin
                  child={child}
                  username={username}
                  refresh={() => logins.refetch()}
                />
              )}
            </section>
          );
        })}
      <button className="soft" onClick={() => navigate("ops")}>
        <Settings />
        设备与 AI 服务
      </button>
    </section>
  );
}

function StudentLogin({
  child,
  username,
  refresh,
}: {
  child: Profile;
  username?: string;
  refresh: () => Promise<unknown>;
}) {
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [saved, finish] = useState(false);
  return (
    <details>
      <summary>{username ? "更改学生登录" : "设置独立学生账号"}</summary>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget,
            fields = new FormData(form);
          wait(true);
          fail("");
          finish(false);
          try {
            await send("studentLogins", {
              child: child.id,
              username: String(fields.get("username")),
              password: String(fields.get("password")),
            });
            form.reset();
            await refresh();
            finish(true);
          } catch (e) {
            fail((e as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          账号（3 至 32 位字母、数字、横线或下划线）
          <input
            name="username"
            required
            pattern="[a-zA-Z0-9_\-]{3,32}"
            defaultValue={username}
            autoCapitalize="none"
            autoComplete="off"
          />
        </label>
        <label>
          新密码（至少 10 位）
          <input
            type="password"
            name="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={128}
          />
        </label>
        {username && <p>保存后，{child.name}需要重新登录。</p>}
        {error && <p role="alert">{error}</p>}
        {saved && <p role="status">已保存学生登录</p>}
        <button className="primary" disabled={busy}>
          保存账号
        </button>
      </form>
    </details>
  );
}
