import { Lightbulb, X } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useView } from "./api";
export const GuideContext = createContext({ role: "parent", hidePlan: false });

function prefix(child: string, role: string) {
  return "zhiya-guide:" + role + ":" + child + ":";
}

export function replayGuides(child: string, role: string) {
  const scope = prefix(child, role);
  for (const key of Object.keys(localStorage))
    if (key.startsWith(scope)) localStorage.removeItem(key);
  useView.setState((state) => ({ guideVersion: state.guideVersion + 1 }));
}

export function Guide({
  child,
  step,
  children,
  onClose,
}: {
  child: string;
  step: string;
  children: ReactNode;
  onClose?: () => void;
}) {
  const { role, hidePlan } = useContext(GuideContext);
  const version = useView((state) => state.guideVersion);
  const key = prefix(child, role) + step;
  const [closed, close] = useState("");
  if (step === "plan" && hidePlan) return null;
  if (closed === key + version || localStorage.getItem(key)) return null;
  return (
    <aside className="guide screen" aria-label="使用提示">
      <Lightbulb size={20} aria-hidden />
      <div>{children}</div>
      <button
        type="button"
        className="link"
        aria-label="关闭提示"
        onClick={() => {
          localStorage.setItem(key, "done");
          close(key + version);
          onClose?.();
        }}
      >
        <X size={19} />
      </button>
    </aside>
  );
}
