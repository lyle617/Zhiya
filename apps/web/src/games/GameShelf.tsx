import { gameMode, gameNames, type GameMode } from "@zhiya/shared";
import { Play, Check } from "lucide-react";
import "./arcade.css";

export function titleOf(mode: GameMode) {
  return gameNames[mode].split(" ").at(-1)!;
}

function Poster({ mode }: { mode: GameMode }) {
  return (
    <svg viewBox="0 0 240 112" className="game-poster" aria-hidden="true">
      {mode === "space_launch" && (
        <>
          <circle cx="200" cy="26" r="26" fill="#9589ff" />
          <ellipse
            cx="200"
            cy="26"
            rx="44"
            ry="6"
            transform="rotate(-19 200 26)"
            stroke="#ffc780"
            strokeWidth="5"
            fill="none"
          />
          <path fill="#333490" d="M-5 90Q52 51 182 84L245 60V120H-5Z" />
          <g transform="rotate(38 115 65)">
            <path fill="#ff7949" d="M99 82L115 132 130 82" />
            <path fill="#ffda61" d="M104 80L115 114 125 80" />
            <path
              fill="#fa5b5c"
              d="M102 54Q80 61 82 92L115 75 148 92Q149 59 127 54"
            />
            <path fill="#f2faff" d="M98 83Q82 39 115 5Q147 39 132 83Z" />
            <path fill="#fed7bb" d="M115 5Q145 36 132 83H123Q133 43 115 5" />
            <path fill="#ff6353" d="M99 29Q103 17 115 5Q127 17 131 29Z" />
            <circle
              cx="115"
              cy="51"
              r="12"
              fill="#39cdee"
              stroke="#444091"
              strokeWidth="5"
            />
            <circle cx="111" cy="47" r="4" fill="white" />
          </g>
        </>
      )}
      {mode === "fishing" && (
        <>
          <path d="M-5 20 Q30 0 87 20T245 5V120H-5Z" fill="#139ad2" />
          <path d="M-5 75Q59 99 207 68T245 112H-5Z" fill="#1676b4" />
          <path
            d="M180 -4V61C180 88 150 81 158 61L163 70"
            fill="none"
            stroke="#effcff"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <path
            d="M69 55 Q26 17 41 60Q29 98 71 69M72 43Q86 3 117 41M88 82Q119 116 117 78"
            fill="#ff8432"
          />
          <ellipse cx="102" cy="60" rx="48" ry="31" fill="#ffaf39" />
          <path
            d="M81 33Q62 55 80 87M112 30Q92 60 112 90"
            fill="none"
            stroke="#fffcdf"
            strokeWidth="12"
          />
          <circle cx="129" cy="51" r="10" fill="white" />
          <circle cx="131" cy="52" r="6" fill="#13395b" />
          <path
            d="M131 66q6 8 12 0"
            fill="none"
            stroke="#7b3a32"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <rect x="172" y="17" width="16" height="26" rx="8" fill="white" />
          <path d="M172 30V24a8 8 0 0116 0v6Z" fill="#ff5957" />
        </>
      )}
      {mode === "dino_bridge" && (
        <>
          <path d="M-5 76Q30 19 111 58T246 32V120H-5" fill="#5cc69a" />
          <path d="M0 76H240V112H0" fill="#5dc9de" />
          <ellipse cx="110" cy="98" rx="78" ry="13" fill="#95dd5f" />
          <path
            d="M64 75l4-25 18 7 1-24 14 6 5-25 14 9 14-17 9 18"
            fill="#ff9648"
          />
          <path
            d="M39 57Q80 86 92 50Q106 12 138 21Q164 22 163 42Q186 52 168 65Q162 71 139 69L135 87Q142 98 116 95L112 87H93Q91 99 75 93L74 85Q46 81 39 57"
            fill="#229263"
            stroke="#116553"
            strokeWidth="3"
          />
          <path d="M99 85Q123 80 121 59L138 67L132 86Z" fill="#ffdf89" />
          <circle cx="143" cy="40" r="9" fill="white" />
          <circle cx="145" cy="41" r="5" fill="#153844" />
          <path
            d="M144 55q9 10 19 0"
            fill="none"
            stroke="#124437"
            strokeWidth="3"
          />
        </>
      )}
      {mode === "bubble_pop" && (
        <>
          {[
            [60, 67, 24],
            [174, 55, 34],
            [109, 47, 36],
            [140, 90, 14],
          ].map(([x, y, r], i) => (
            <g key={i} transform={`translate(${x} ${y})`}>
              <circle
                r={r}
                fill={["#66dfff", "#f9bc65", "#ff8ecb", "#9debbc"][i]}
                stroke="#fff9"
                strokeWidth="3"
              />
              <ellipse
                cx={-r * 0.24}
                cy={-r * 0.52}
                rx={r * 0.33}
                ry={r * 0.15}
                fill="white"
                transform="rotate(-21)"
              />
              <path
                d={`M${-r * 0.34} 4q${r * 0.34} ${r * 0.41} ${r * 0.68} 0`}
                stroke="#563b78"
                strokeWidth="2.5"
                fill="none"
              />
              <circle cx={-r * 0.4} r="2.8" fill="#512f64" />
              <circle cx={r * 0.4} r="2.8" fill="#512f64" />
            </g>
          ))}
        </>
      )}
      {mode === "lego_tower" && (
        <>
          <path d="M0 78Q68 57 141 75T240 67V112H0Z" fill="#e5a565" />
          {["#4e83ee", "#ff7064", "#34b785", "#ffbf27"].map((color, i) => (
            <g
              key={i}
              fill={color}
              transform={`translate(${55 + i * 14} ${81 - i * 21})`}
            >
              {[0, 1, 2].map((x) => (
                <rect
                  key={x}
                  x={7 + x * 28}
                  y="-7"
                  width="17"
                  height="11"
                  rx="4"
                />
              ))}
              <rect width="86" height="22" rx="4" />
              <path d="M2 17H84V22H2" fill="#46294533" />
              <path
                d="M6 4H79"
                stroke="#fff7"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </g>
          ))}
        </>
      )}
      {mode === "memory_flip" && (
        <g transform="translate(82 10)">
          <rect
            x="-37"
            y="14"
            width="66"
            height="82"
            rx="12"
            transform="rotate(-14)"
            fill="#be7afe"
            stroke="white"
            strokeWidth="4"
          />
          <rect
            x="42"
            y="-5"
            width="66"
            height="82"
            rx="12"
            transform="rotate(14)"
            fill="#ffbe45"
            stroke="white"
            strokeWidth="4"
          />
          <rect
            width="72"
            height="90"
            rx="12"
            fill="#2b66ac"
            stroke="white"
            strokeWidth="4"
          />
          <path
            d="M21 32C21 10 53 13 51 31Q51 39 39 44L36 52M36 66v1"
            stroke="white"
            strokeWidth="10"
            fill="none"
            strokeLinecap="round"
          />
        </g>
      )}
      {mode === "match_pairs" && (
        <>
          {["#3879e0", "#ee7051"].map((color, i) => (
            <g
              key={color}
              transform={`translate(${44 + 80 * i} 25) rotate(${i ? 12 : -10} 32 33)`}
            >
              <rect
                width="66"
                height="70"
                rx="13"
                fill={color}
                stroke="#fffdf1"
                strokeWidth="5"
              />
              <path
                fill="#fff"
                d="M33 12L39 26 55 28 43 40 46 55 33 48 19 55 22 40 11 28 27 26Z"
              />
            </g>
          ))}
        </>
      )}
      {[
        [25, 34],
        [201, 83],
        [57, 13],
        [215, 53],
      ].map(([x, y]) => (
        <path
          key={x}
          transform={`translate(${x} ${y})`}
          fill="#fffde5"
          d="M0 -8L2 -2 7 0 2 2 0 8 -2 2 -7 0 -2 -2Z"
        />
      ))}
    </svg>
  );
}

export function GameShelf({
  choose,
  current,
  redo,
}: {
  choose: (mode: GameMode) => void;
  current?: GameMode;
  redo?: boolean;
}) {
  return (
    <div className="game-shelf">
      {gameMode.options.map((mode) => (
        <button
          type="button"
          data-mode={mode}
          key={mode}
          onClick={() => choose(mode)}
          aria-pressed={current ? mode === current : undefined}
          disabled={redo && (mode === "match_pairs" || mode === "memory_flip")}
        >
          <Poster mode={mode} />
          <span>
            {titleOf(mode)}
            {mode === current ? (
              <Check size={19} />
            ) : (
              <Play size={15} fill="currentColor" />
            )}
          </span>
        </button>
      ))}
    </div>
  );
}
