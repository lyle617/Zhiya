import { useEffect, useState, useRef } from "react";
import {
  ChevronRight,
  Target,
  Calculator,
  BookOpen,
  Languages,
  Undo2,
  Trash2,
  PencilLine,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { listPlugins, useView } from "./api";

import { Stage } from "./games/Stage";
import { drillNames } from "@zhiya/shared";
export { Drills } from "./games/Game";
const skins = ["清爽进度", "🦖 恐龙过河", "🧱 乐高拼塔"];
export function Track({ value, total }: { value: number; total: number }) {
  const [skin, pick] = useState(
    () => localStorage.getItem("zhiya-skin") || skins[0],
  );
  return (
    <div className="track">
      <div className="segments" aria-label="进度皮肤">
        {skins.map((label) => (
          <button
            key={label}
            aria-pressed={skin === label}
            onClick={() => {
              pick(label);
              localStorage.setItem("zhiya-skin", label);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {skin === skins[0] ? (
        <progress aria-label="本轮进度" value={value} max={total} />
      ) : (
        <Stage
          value={value}
          total={total}
          mode={skin === skins[1] ? "dino_bridge" : "lego_tower"}
        />
      )}
    </div>
  );
}
const names: Record<string, string> = drillNames;
export function DrillLinks() {
  const { navigate } = useView();
  const plugins = useQuery({
    queryKey: ["plugins"],
    queryFn: listPlugins,
    staleTime: Infinity,
  });
  return (
    <section className="stack">
      <h2>
        <Target />
        互动闯关
      </h2>
      {plugins.isError && (
        <button className="soft" onClick={() => plugins.refetch()}>
          重新加载题型
        </button>
      )}
      <div className="drill-links">
        {plugins.data
          ?.filter((p) => names[p.type])
          .map((p) => {
            const Icon =
              p.subject === "数学"
                ? Calculator
                : p.type === "cn.word_to_pinyin"
                  ? Languages
                  : BookOpen;
            return (
              <button
                key={p.type}
                className={
                  "activity " +
                  (p.subject === "数学"
                    ? "blue"
                    : p.type === "cn.word_to_pinyin"
                      ? "purple"
                      : "teal")
                }
                onClick={() => navigate("drill:" + p.type)}
              >
                <Icon />
                {names[p.type]}
                <ChevronRight size={18} />
              </button>
            );
          })}
      </div>
    </section>
  );
}

export function Scratch() {
  const board = useRef<HTMLCanvasElement>(null);
  const history = useRef<ImageData[]>([]);
  const pointer = useRef<number | null>(null);
  function pen(e: React.PointerEvent<HTMLCanvasElement>, start: boolean) {
    const canvas = e.currentTarget;
    if (!e.isPrimary || (start && pointer.current !== null)) return;
    if (start) {
      pointer.current = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
    }
    if (
      pointer.current !== e.pointerId ||
      !canvas.hasPointerCapture(e.pointerId)
    )
      return;
    const bounds = canvas.getBoundingClientRect();
    const ctx = canvas.getContext("2d")!;
    const x = ((e.clientX - bounds.left) * canvas.width) / bounds.width;
    const y = ((e.clientY - bounds.top) * canvas.height) / bounds.height;
    if (start) {
      if (history.current.length === 12) history.current.shift();
      history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
      ctx.lineCap = "round";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#253d58";
      ctx.beginPath();
      ctx.moveTo(x, y);
    }
    ctx.lineTo(x + 0.01, y);
    ctx.stroke();
  }
  return (
    <details className="scratch">
      <summary>
        <PencilLine size={19} />
        方格草稿纸
      </summary>
      <canvas
        ref={board}
        className="scratch-grid"
        width="800"
        height="440"
        aria-label="竖式草稿纸"
        onPointerDown={(e) => pen(e, true)}
        onPointerMove={(e) => pen(e, false)}
        onLostPointerCapture={() => (pointer.current = null)}
      />
      <div className="row">
        <button
          className="link"
          onClick={() => {
            const previous = history.current.pop();
            if (previous)
              board.current!.getContext("2d")!.putImageData(previous, 0, 0);
          }}
        >
          <Undo2 />
          撤销
        </button>
        <button
          className="link"
          onClick={() => {
            board.current!.getContext("2d")!.clearRect(0, 0, 800, 440);
            history.current = [];
          }}
        >
          <Trash2 />
          清空
        </button>
      </div>
    </details>
  );
}
