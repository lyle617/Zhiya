import { useState, useRef } from "react";
import {
  Gamepad2,
  LayoutGrid,
  Map,
  Calculator,
  BookOpen,
  Languages,
  Undo2,
  Trash2,
  PencilLine,
  Eraser,
  Sparkles,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { listPlugins, useView, type State } from "./api";
import { IslandMap, Buddy } from "./games/IslandMap";

import { Stage } from "./games/Stage";
import { GameShelf } from "./games/GameShelf";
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
export function DrillLinks({
  childId,
  stars,
  islands,
}: {
  childId: string;
  stars: number;
  islands: State["islands"];
}) {
  const [map, showMap] = useState(true);
  const { navigate } = useView();
  const subjectKey = "zhiya-drill-type:" + childId;
  const [subject, setSubject] = useState(
    () => sessionStorage.getItem(subjectKey) || "math.calc_choice",
  );
  const plugins = useQuery({
    queryKey: ["plugins"],
    queryFn: listPlugins,
    staleTime: Infinity,
  });
  const available = plugins.data?.filter((p) => names[p.type]) ?? [];
  const selected = available.find((p) => p.type === subject) ?? available[0];
  return (
    <section className="stack arcade-lobby">
      <div className="island-heading">
        <Buddy id={childId} stars={stars} dressUp />
        <h2>
          <Gamepad2 />
          互动闯关
        </h2>
        <button className="soft" onClick={() => showMap(!map)}>
          {map ? <LayoutGrid /> : <Map />}
          {map ? "列表" : "地图"}
        </button>
      </div>
      {plugins.isError && (
        <button className="soft" onClick={() => plugins.refetch()}>
          重新加载题型
        </button>
      )}
      <div className="arcade-subjects" aria-label="闯关题型">
        {available.map((p) => {
          const Icon =
            p.subject === "数学"
              ? Calculator
              : p.type === "cn.word_to_pinyin"
                ? Languages
                : BookOpen;
          return (
            <button
              key={p.type}
              aria-pressed={p.type === selected?.type}
              onClick={() => {
                sessionStorage.setItem(subjectKey, p.type);
                setSubject(p.type);
              }}
            >
              <Icon />
              {p.subject === "数学"
                ? "口算"
                : p.type === "cn.word_to_pinyin"
                  ? "选拼音"
                  : "选词语"}
            </button>
          );
        })}
      </div>
      {selected &&
        (map ? (
          <IslandMap
            progress={islands.filter((p) => p.subject === selected.type)}
            choose={(mode) => navigate("drill:" + selected.type + "::" + mode)}
          />
        ) : (
          <GameShelf
            choose={(mode) => navigate("drill:" + selected.type + "::" + mode)}
          />
        ))}
    </section>
  );
}

export function Scratch({
  defaultOpen = false,
  onInspect,
  inspectBusy = false,
}: {
  defaultOpen?: boolean;
  onInspect?: (jpeg: string) => void;
  inspectBusy?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [erase, tool] = useState(false);
  const [hasInk, ink] = useState(false);
  function updateInk() {
    const node = board.current!;
    ink(
      node
        .getContext("2d")!
        .getImageData(0, 0, node.width, node.height)
        .data.some((v) => v !== 0),
    );
  }
  function inspect() {
    const node = board.current!;
    const output = document.createElement("canvas");
    const scale = Math.min(1, 1024 / Math.max(node.width, node.height));
    output.width = Math.round(node.width * scale);
    output.height = Math.round(node.height * scale);
    const ctx = output.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, node.width, node.height);
    ctx.strokeStyle = "#dce1e5";
    for (let x = 0; x < node.width; x += 80) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, node.height);
    }
    for (let y = 0; y < node.height; y += 80) {
      ctx.moveTo(0, y);
      ctx.lineTo(node.width, y);
    }
    ctx.stroke();
    ctx.drawImage(node, 0, 0);
    onInspect?.(output.toDataURL("image/jpeg", 0.82));
  }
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
      ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
      ctx.lineWidth = erase ? 42 : 4;
      if (!erase) ink(true);
      ctx.strokeStyle = "#253d58";
      ctx.beginPath();
      ctx.moveTo(x, y);
    }
    ctx.lineTo(x + 0.01, y);
    ctx.stroke();
  }
  return (
    <details
      className="scratch"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="flex items-center gap-2 min-h-12">
        <PencilLine size={19} />
        方格草稿纸
      </summary>
      <div className="row">
        <button
          className="soft"
          aria-pressed={!erase}
          onClick={() => tool(false)}
        >
          <PencilLine />
          画笔
        </button>
        <button
          className="soft"
          aria-pressed={erase}
          onClick={() => tool(true)}
        >
          <Eraser />
          橡皮
        </button>
      </div>
      <canvas
        ref={board}
        className="scratch-grid"
        width="800"
        height="440"
        aria-label="竖式草稿纸"
        onPointerDown={(e) => pen(e, true)}
        onPointerMove={(e) => pen(e, false)}
        onLostPointerCapture={() => {
          pointer.current = null;
          updateInk();
        }}
      />
      <div className="row">
        <button
          className="link"
          onClick={() => {
            const previous = history.current.pop();
            if (previous)
              board.current!.getContext("2d")!.putImageData(previous, 0, 0);
            updateInk();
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
            ink(false);
          }}
        >
          <Trash2 />
          清空
        </button>
        {onInspect && (
          <button
            className="primary"
            disabled={!hasInk || inspectBusy}
            onClick={inspect}
          >
            <Sparkles />
            请小芽看草稿
          </button>
        )}
      </div>
    </details>
  );
}
