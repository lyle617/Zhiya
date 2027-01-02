import { useRef, useState } from "react";
import type { GameMode } from "@zhiya/shared";
import {
  Blocks,
  Fish,
  Footprints,
  Rocket,
  Bubbles,
  PanelsTopLeft,
  Puzzle,
  Crown,
  Flower2,
  Sparkles,
  X,
  Star,
} from "lucide-react";
import type { State } from "../api";
import { titleOf } from "./GameShelf";
import "./islands.css";

const stops = [
  ["fishing", Fish, 13, 60, "#17769b"],
  ["dino_bridge", Footprints, 25, 24, "#287751"],
  ["memory_flip", PanelsTopLeft, 42, 56, "#a65238"],
  ["lego_tower", Blocks, 54, 22, "#b95d18"],
  ["bubble_pop", Bubbles, 69, 53, "#7a51b8"],
  ["space_launch", Rocket, 84, 24, "#404ca3"],
  ["match_pairs", Puzzle, 87, 77, "#237475"],
] as const;

export function IslandMap({
  progress,
  choose,
}: {
  progress: State["islands"];
  choose: (mode: GameMode) => void;
}) {
  return (
    <div className="island-map">
      <img src="/islands/island.webp" alt="" />
      {stops.map(([mode, Icon, x, y, color]) => {
        const clears = progress.find((p) => p.mode === mode)?.clears ?? 0;
        return (
          <button
            key={mode}
            type="button"
            className="island-stop"
            data-mode={mode}
            style={{ left: x + "%", top: y + "%", color }}
            aria-label={titleOf(mode)}
            title={titleOf(mode) + " · 第 " + (clears + 1) + " 关"}
            onClick={() => choose(mode)}
          >
            <span className="island-emblem" style={{ background: color }}>
              <Icon aria-hidden />
              {clears > 0 && (
                <Star className="island-won" fill="#ffd346" size={21} />
              )}
            </span>
            <strong>{titleOf(mode)}</strong>
            {clears > 0 && <small>第 {clears + 1} 关</small>}
          </button>
        );
      })}
    </div>
  );
}

const looks = [
  { name: "探险小芽", cost: 0, icon: null },
  { name: "花朵发饰", cost: 4, icon: Flower2 },
  { name: "星光披风", cost: 12, icon: Sparkles },
  { name: "金色王冠", cost: 24, icon: Crown },
];

function Portrait({ look }: { look: number }) {
  const Icon = looks[look].icon;
  return (
    <span className={"island-buddy look-" + look}>
      <img alt="小芽" src="/islands/buddy.webp" />
      {Icon && (
        <Icon
          fill={look === 1 ? "#ff8e99" : "#ffcc44"}
          stroke={look === 1 ? "#943946" : "#824915"}
        />
      )}
    </span>
  );
}
export function Buddy({
  id,
  stars,
  dressUp = false,
}: {
  id: string;
  stars: number;
  dressUp?: boolean;
}) {
  const key = "zhiya-outfit:" + id;
  const [selected, setSelected] = useState(() =>
    Number(localStorage.getItem(key)),
  );
  const look = looks[selected]?.cost <= stars ? selected : 0;
  const dialog = useRef<HTMLDialogElement>(null);
  if (!dressUp) return <Portrait look={look} />;
  return (
    <>
      <button
        type="button"
        className="buddy-open"
        title="给小芽换装"
        onClick={() => dialog.current?.showModal()}
      >
        <Portrait look={look} />
        换装
      </button>
      <dialog ref={dialog} className="game-chooser buddy-wardrobe">
        <div className="line">
          <h2>小芽的衣橱</h2>
          <b>{stars} 颗星</b>
          <button
            className="soft"
            aria-label="关闭衣橱"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <div className="buddy-looks">
          {looks.map(({ name, cost }, i) => (
            <button
              key={name}
              className="soft"
              aria-pressed={look === i}
              disabled={stars < cost}
              onClick={() => {
                localStorage.setItem(key, String(i));
                setSelected(i);
                dialog.current?.close();
              }}
            >
              <Portrait look={i} />
              <strong>{name}</strong>
              <small>
                {stars < cost
                  ? "还差 " + (cost - stars) + " 颗星"
                  : look === i
                    ? "穿戴中"
                    : "穿上"}
              </small>
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}
