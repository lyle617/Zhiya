import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Board, Feedback } from "./MatchPairs";
import "./adventures.css";

type Phase = "idle" | "acting" | "awaiting";

type Spot = {
  x: number;
  y: number;
  dir: 1 | -1;
};

const HOOK_HOME = { x: 50, y: 29 };
const PAD_POS = { x: 50, y: 84 };
const ACTION_MS = 250;

const PINYIN_RE = /[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

function textMetrics(label: string) {
  let units = 0;
  for (const ch of label) {
    units += ch.charCodeAt(0) > 255 ? 2 : 1.05;
  }
  const sizeClass =
    units <= 6.4
      ? "adv-text-lg"
      : units <= 11.5
        ? "adv-text-md"
        : "adv-text-sm";
  const isPinyin = PINYIN_RE.test(label);
  return `${sizeClass}${isPinyin ? " adv-badge--pinyin" : ""}`;
}

function getFishSpots(count: number): Spot[] {
  if (count <= 1) return [{ x: 50, y: 56, dir: 1 }];
  if (count === 2)
    return [
      { x: 27, y: 54, dir: 1 },
      { x: 73, y: 57, dir: -1 },
    ];
  if (count === 3)
    return [
      { x: 25, y: 44, dir: 1 },
      { x: 75, y: 46, dir: -1 },
      { x: 50, y: 73, dir: 1 },
    ];
  if (count === 4)
    return [
      { x: 26, y: 38, dir: 1 },
      { x: 74, y: 38, dir: -1 },
      { x: 27, y: 78, dir: 1 },
      { x: 73, y: 78, dir: -1 },
    ];
  if (count === 5)
    return [
      { x: 25, y: 38, dir: 1 },
      { x: 75, y: 40, dir: -1 },
      { x: 50, y: 57, dir: 1 },
      { x: 26, y: 76, dir: 1 },
      { x: 74, y: 78, dir: -1 },
    ];
  return Array.from({ length: count }, (_, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const totalRows = Math.ceil(count / 2);
    const y = 36 + (row * 42) / Math.max(1, totalRows - 1) + col * 2;
    return {
      x: col === 0 ? 25 : 75,
      y: Math.min(81, y),
      dir: col === 0 ? 1 : -1,
    };
  });
}

function getPlanetSpots(count: number): Spot[] {
  if (count <= 1) return [{ x: 50, y: 30, dir: 1 }];
  if (count === 2)
    return [
      { x: 27, y: 36, dir: 1 },
      { x: 73, y: 36, dir: -1 },
    ];
  if (count === 3)
    return [
      { x: 23, y: 47, dir: 1 },
      { x: 50, y: 22, dir: 1 },
      { x: 77, y: 47, dir: -1 },
    ];
  if (count === 4)
    return [
      { x: 27, y: 22, dir: 1 },
      { x: 73, y: 22, dir: -1 },
      { x: 23, y: 65, dir: 1 },
      { x: 77, y: 65, dir: -1 },
    ];
  if (count === 5)
    return [
      { x: 24, y: 23, dir: 1 },
      { x: 50, y: 18, dir: 1 },
      { x: 76, y: 23, dir: -1 },
      { x: 21, y: 54, dir: 1 },
      { x: 79, y: 54, dir: -1 },
    ];
  return Array.from({ length: count }, (_, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const totalRows = Math.ceil(count / 2);
    const y = 20 + (row * 45) / Math.max(1, totalRows - 1);
    return {
      x: col === 0 ? 23 : 77,
      y: Math.min(66, y),
      dir: col === 0 ? 1 : -1,
    };
  });
}

function bitePointForFish(
  spot: Spot,
  stageSize: { w: number; h: number },
): { x: number; y: number } {
  const mouthOffsetPx = Math.min(36, Math.max(22, stageSize.w * 0.068));
  const x =
    spot.x + (spot.dir * mouthOffsetPx * 100) / Math.max(240, stageSize.w);
  const y = spot.y - (13 * 100) / Math.max(240, stageSize.h);
  return {
    x: Math.max(10, Math.min(90, x)),
    y: Math.max(24, Math.min(86, y)),
  };
}

function findSpatialNeighbor(
  spots: Spot[],
  current: number | null,
  key: string,
): number {
  const n = spots.length;
  if (n <= 1) return 0;
  if (current === null || current < 0 || current >= n) {
    return key === "ArrowLeft" || key === "ArrowUp" ? n - 1 : 0;
  }
  const from = spots[current];
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    if (i === current) continue;
    const dx = spots[i].x - from.x;
    const dy = spots[i].y - from.y;
    let valid = false;
    let primary = 0;
    let secondary = 0;
    if (key === "ArrowRight" && dx > 4) {
      valid = true;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (key === "ArrowLeft" && dx < -4) {
      valid = true;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (key === "ArrowDown" && dy > 4) {
      valid = true;
      primary = dy;
      secondary = Math.abs(dx);
    } else if (key === "ArrowUp" && dy < -4) {
      valid = true;
      primary = -dy;
      secondary = Math.abs(dx);
    }
    if (valid) {
      const score = primary + secondary * 1.45;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
  }
  if (best >= 0) return best;
  return key === "ArrowLeft" || key === "ArrowUp"
    ? (current - 1 + n) % n
    : (current + 1) % n;
}

/* ================= SVG ARTWORK SUBCOMPONENTS ================= */

function FishingBackdrop({ uid }: { uid: string }) {
  return (
    <svg
      aria-hidden="true"
      className="adv-backdrop"
      viewBox="0 0 800 360"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`${uid}-ray`} x1="0.2" y1="0" x2="0.65" y2="1">
          <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.32" />
          <stop offset="65%" stopColor="#7dd3fc" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-sand`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e6f8c" />
          <stop offset="35%" stopColor="#26798e" />
          <stop offset="100%" stopColor="#164e68" />
        </linearGradient>
      </defs>

      {/* Sky sun & soft clouds */}
      <circle cx="676" cy="30" r="21" fill="#fde047" opacity="0.92" />
      <circle cx="676" cy="30" r="31" fill="#fef08a" opacity="0.28" />
      <g fill="#ffffff" opacity="0.86">
        <rect x="108" y="24" width="68" height="15" rx="7.5" />
        <circle cx="128" cy="24" r="12" />
        <circle cx="149" cy="22" r="14" />
        <rect x="548" y="18" width="54" height="12" rx="6" opacity="0.7" />
        <circle cx="566" cy="18" r="9" opacity="0.7" />
      </g>

      {/* Rolling ocean surface waves */}
      <path
        className="adv-wave-back"
        fill="#62cef0"
        opacity="0.7"
        d="M-30 62 Q55 50 140 62 T310 62 T480 62 T650 62 T830 62 V84 H-30 Z"
      />
      <path
        className="adv-wave-front"
        fill="#26a9d8"
        d="M-30 68 Q65 57 160 68 T350 68 T540 68 T730 68 T840 68 V88 H-30 Z"
      />
      <path
        fill="none"
        stroke="#e0f7ff"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.65"
        d="M42 74 q38 -5 76 0 M248 73 q42 -5 84 0 M512 74 q46 -6 90 0 M686 73 q32 -4 64 0"
      />

      {/* Underwater sunbeams (god-rays) */}
      <polygon
        className="adv-ray"
        fill={`url(#${uid}-ray)`}
        points="155,70 235,70 320,320 190,320"
      />
      <polygon
        className="adv-ray adv-ray--alt"
        fill={`url(#${uid}-ray)`}
        points="365,70 455,70 555,335 405,335"
      />
      <polygon
        className="adv-ray"
        fill={`url(#${uid}-ray)`}
        points="585,70 650,70 735,305 630,305"
      />

      {/* Far parallax silhouette reef & tiny background fish school */}
      <path
        fill="#093f66"
        opacity="0.45"
        d="M0 296 Q110 264 225 288 T460 282 T685 272 T800 288 V360 H0 Z"
      />
      <g className="adv-minnows" fill="#7dd3fc" opacity="0.24">
        <ellipse cx="210" cy="156" rx="8" ry="3.5" />
        <polygon points="199,156 204,152 204,160" />
        <ellipse cx="228" cy="164" rx="7" ry="3" />
        <polygon points="218,164 222,161 222,167" />
        <ellipse cx="222" cy="148" rx="6.5" ry="2.8" />
        <ellipse cx="566" cy="210" rx="8" ry="3.5" />
        <polygon points="577,210 572,206 572,214" />
        <ellipse cx="550" cy="218" rx="6.5" ry="2.8" />
      </g>

      {/* Seabed ridges */}
      <path
        fill={`url(#${uid}-sand)`}
        d="M0 322 Q150 302 315 320 T635 314 T800 324 V360 H0 Z"
      />
      <path
        fill="#0d3b56"
        opacity="0.55"
        d="M0 338 Q200 324 410 338 T800 330 V360 H0 Z"
      />

      {/* Left coral & swaying kelp */}
      <g className="adv-kelp" stroke="none">
        <path
          fill="#10b981"
          opacity="0.82"
          d="M38 352 Q24 312 42 276 Q56 244 36 212 Q52 238 54 274 Q42 310 52 352 Z"
        />
        <path
          fill="#34d399"
          opacity="0.78"
          d="M64 354 Q48 320 66 292 Q80 268 64 240 Q80 264 78 294 Q64 322 76 354 Z"
        />
      </g>
      {/* Pink branching coral */}
      <path
        fill="#fb7185"
        opacity="0.88"
        d="M96 346 V318 Q80 310 80 296 A5 5 0 0 1 90 296 Q90 305 97 310 V290 A5 5 0 0 1 107 290 V308 Q115 303 116 294 A5 5 0 0 1 126 295 Q124 311 107 318 V346 Z"
      />

      {/* Right swaying kelp, purple coral, pearl clam & cute starfish */}
      <g className="adv-kelp adv-kelp--alt" stroke="none">
        <path
          fill="#10b981"
          opacity="0.82"
          d="M754 354 Q770 312 750 274 Q734 240 754 206 Q736 238 738 274 Q752 312 740 354 Z"
        />
        <path
          fill="#2dd4bf"
          opacity="0.74"
          d="M724 354 Q738 322 722 294 Q710 270 724 248 Q710 272 712 296 Q726 324 714 354 Z"
        />
      </g>
      <path
        fill="#a78bfa"
        opacity="0.84"
        d="M684 346 V320 Q670 314 669 300 A5 5 0 0 1 679 300 Q680 308 685 312 V294 A5 5 0 0 1 695 294 V314 Q703 308 704 299 A5 5 0 0 1 714 300 Q712 315 695 321 V346 Z"
      />
      {/* Cute starfish & pearl shell on seabed */}
      <g transform="translate(166 334)">
        <polygon
          fill="#fb923c"
          points="12,0 15.5,7.5 24,8.5 17.5,14 19.5,22 12,18 4.5,22 6.5,14 0,8.5 8.5,7.5"
        />
        <circle cx="10" cy="11" r="1.1" fill="#431407" />
        <circle cx="14" cy="11" r="1.1" fill="#431407" />
      </g>
      <g transform="translate(612 332)">
        <ellipse cx="16" cy="12" rx="15" ry="7" fill="#f472b6" />
        <path d="M2 11 Q16 -3 30 11 Z" fill="#fbcfe8" />
        <circle cx="16" cy="10" r="4.2" fill="#fffbeb" />
      </g>

      {/* Ambient rising bubbles */}
      {[
        { cx: 92, cy: 280, r: 4.5, d: "0s" },
        { cx: 186, cy: 310, r: 3.2, d: "-2.1s" },
        { cx: 342, cy: 320, r: 5, d: "-4.2s" },
        { cx: 472, cy: 298, r: 3.6, d: "-1.3s" },
        { cx: 638, cy: 304, r: 4.8, d: "-3.4s" },
        { cx: 718, cy: 276, r: 3.4, d: "-5.1s" },
      ].map((b, idx) => (
        <circle
          key={idx}
          className="adv-sea-bubble"
          cx={b.cx}
          cy={b.cy}
          r={b.r}
          fill="rgba(224, 247, 255, 0.35)"
          stroke="rgba(255, 255, 255, 0.65)"
          strokeWidth="1.2"
          style={{ animationDelay: b.d }}
        />
      ))}
    </svg>
  );
}

function SpaceBackdrop({
  uid,
  matchedCount,
  totalCount,
}: {
  uid: string;
  matchedCount: number;
  totalCount: number;
}) {
  const constellationNodes = Array.from({ length: totalCount }, (_, i) => {
    const span = Math.min(220, totalCount * 42);
    const startX = 400 - span / 2;
    const x = totalCount === 1 ? 400 : startX + (i * span) / (totalCount - 1);
    const y = 22 + (i % 2 === 0 ? 0 : 8);
    return { x, y, lit: i < matchedCount };
  });

  return (
    <svg
      aria-hidden="true"
      className="adv-backdrop"
      viewBox="0 0 800 360"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`${uid}-horizon`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#263b7d" />
          <stop offset="40%" stopColor="#19285c" />
          <stop offset="100%" stopColor="#0d1638" />
        </linearGradient>
        <linearGradient id={`${uid}-comet`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fde047" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Distant spiral galaxy swirl */}
      <g transform="translate(402 122) rotate(-14)" opacity="0.22">
        <ellipse cx="0" cy="0" rx="68" ry="20" fill="#c084fc" />
        <ellipse cx="0" cy="0" rx="38" ry="11" fill="#f0abfc" />
        <ellipse cx="0" cy="0" rx="14" ry="5" fill="#fffbeb" />
      </g>

      {/* Twinkling starfield */}
      {[
        { x: 56, y: 38, r: 2.1, c: "adv-star-twinkle" },
        { x: 128, y: 74, r: 1.5, c: "adv-star-twinkle--b" },
        { x: 194, y: 28, r: 2.4, c: "adv-star-twinkle--c" },
        { x: 286, y: 58, r: 1.7, c: "adv-star-twinkle" },
        { x: 332, y: 148, r: 1.5, c: "adv-star-twinkle--b" },
        { x: 468, y: 152, r: 1.8, c: "adv-star-twinkle--c" },
        { x: 522, y: 48, r: 2.2, c: "adv-star-twinkle" },
        { x: 618, y: 30, r: 1.6, c: "adv-star-twinkle--b" },
        { x: 696, y: 66, r: 2.5, c: "adv-star-twinkle--c" },
        { x: 748, y: 124, r: 1.8, c: "adv-star-twinkle" },
        { x: 74, y: 162, r: 1.9, c: "adv-star-twinkle--c" },
        { x: 88, y: 244, r: 1.6, c: "adv-star-twinkle--b" },
        { x: 712, y: 232, r: 2.0, c: "adv-star-twinkle" },
        { x: 400, y: 196, r: 1.5, c: "adv-star-twinkle--b" },
      ].map((s, i) => (
        <circle
          key={i}
          className={s.c}
          cx={s.x}
          cy={s.y}
          r={s.r}
          fill="#f8fafc"
        />
      ))}

      {/* Four-point diamond sparkle stars */}
      {[
        { x: 102, y: 112, s: 1 },
        { x: 672, y: 118, s: 1.1 },
        { x: 350, y: 82, s: 0.85 },
        { x: 458, y: 88, s: 0.9 },
      ].map((d, i) => (
        <path
          key={i}
          className="adv-star-twinkle adv-star-twinkle--c"
          transform={`translate(${d.x} ${d.y}) scale(${d.s})`}
          fill="#fde68a"
          d="M0 -7 Q1 -1 7 0 Q1 1 0 7 Q-1 1 -7 0 Q-1 -1 0 -7 Z"
        />
      ))}

      {/* Progress constellation in top sky */}
      {constellationNodes.length > 1 && (
        <polyline
          fill="none"
          stroke="rgba(148, 163, 184, 0.32)"
          strokeWidth="1.6"
          strokeDasharray="4 4"
          points={constellationNodes.map((n) => `${n.x},${n.y}`).join(" ")}
        />
      )}
      {constellationNodes.map((n, i) => (
        <g key={i} transform={`translate(${n.x} ${n.y})`}>
          <circle
            r={n.lit ? 5.5 : 3.2}
            fill={n.lit ? "#fde047" : "#475569"}
            opacity={n.lit ? 1 : 0.6}
          />
          {n.lit && (
            <circle
              r="9"
              fill="none"
              stroke="#fde047"
              strokeWidth="1.2"
              opacity="0.45"
            />
          )}
        </g>
      ))}

      {/* Shooting comet */}
      <g className="adv-comet" transform="translate(690 42) rotate(-20)">
        <rect
          x="0"
          y="-2"
          width="66"
          height="4"
          rx="2"
          fill={`url(#${uid}-comet)`}
        />
        <circle cx="2" cy="0" r="3.5" fill="#fffbeb" />
      </g>

      {/* Curved planetary moon-base horizon */}
      <path
        fill={`url(#${uid}-horizon)`}
        d="M-20 326 Q400 264 820 326 V365 H-20 Z"
      />
      <path
        fill="none"
        stroke="#60a5fa"
        strokeWidth="2"
        opacity="0.35"
        d="M-20 326 Q400 264 820 326"
      />

      {/* Moon craters & space dome on left, radar dish on right */}
      <ellipse
        cx="182"
        cy="332"
        rx="24"
        ry="6.5"
        fill="#111d4a"
        opacity="0.7"
      />
      <ellipse
        cx="614"
        cy="334"
        rx="28"
        ry="7.5"
        fill="#111d4a"
        opacity="0.7"
      />
      {/* Mini space habitat dome */}
      <g transform="translate(96 300)">
        <path d="M4 22 A18 16 0 0 1 40 22 Z" fill="#38bdf8" opacity="0.38" />
        <rect x="0" y="21" width="44" height="6" rx="3" fill="#64748b" />
        <circle cx="15" cy="16" r="2.2" fill="#fde047" />
        <circle cx="26" cy="16" r="2.2" fill="#fde047" />
      </g>
      {/* Sweeping radar dish */}
      <g transform="translate(674 294)">
        <rect x="14" y="18" width="6" height="14" rx="2" fill="#64748b" />
        <path
          d="M8 32 H26"
          stroke="#94a3b8"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <g className="adv-radar-dish">
          <path
            d="M4 10 Q17 24 30 10"
            fill="none"
            stroke="#93c5fd"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="17"
            y1="16"
            x2="17"
            y2="5"
            stroke="#fde047"
            strokeWidth="2"
          />
          <circle cx="17" cy="4" r="2.5" fill="#fde047" />
        </g>
      </g>
    </svg>
  );
}

function FishSvg({
  variant,
  uid,
  flipped,
  isAimed,
  isCorrect,
  isWrong,
  isSolution,
}: {
  variant: number;
  uid: string;
  flipped: boolean;
  isAimed: boolean;
  isCorrect: boolean;
  isWrong: boolean;
  isSolution: boolean;
}) {
  const palettes = [
    { a: "#ff9e44", b: "#f95738", fin: "#fde047", stripe: "#fff7ed" },
    { a: "#34d399", b: "#0d9488", fin: "#fde047", stripe: "#ccfbf1" },
    { a: "#a78bfa", b: "#6d4aff", fin: "#facc15", stripe: "#ede9fe" },
    { a: "#fde047", b: "#f59e0b", fin: "#38bdf8", stripe: "#fef9c3" },
  ];
  const pal = palettes[variant % palettes.length];
  const gradId = `${uid}-fish-${variant}`;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 124 76"
      className={`adv-fish-art${flipped ? " adv-fish--flip" : ""}`}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0.9" y2="1">
          <stop offset="0%" stopColor={pal.a} />
          <stop offset="100%" stopColor={pal.b} />
        </linearGradient>
      </defs>

      {/* Solution golden pearl halo */}
      {isSolution && (
        <ellipse
          cx="66"
          cy="38"
          rx="54"
          ry="32"
          fill="rgba(250, 204, 21, 0.16)"
          stroke="#fde047"
          strokeWidth="2.6"
          strokeDasharray="6 5"
        />
      )}

      {/* Aimed sonar ring */}
      {isAimed && !isCorrect && !isWrong && (
        <ellipse
          cx="66"
          cy="38"
          rx="52"
          ry="30"
          fill="rgba(56, 189, 248, 0.14)"
          stroke="#fde047"
          strokeWidth="2.2"
          strokeDasharray="5 4"
        />
      )}

      <g transform={flipped ? "translate(124 0) scale(-1 1)" : undefined}>
        {/* Dorsal fin */}
        <path
          d="M44 19 Q58 3 78 16 Q66 21 44 19 Z"
          fill={pal.fin}
          stroke="rgba(15, 23, 42, 0.18)"
          strokeWidth="1.2"
        />
        {/* Ventral fin */}
        <path d="M50 55 Q60 67 72 56 Z" fill={pal.fin} opacity="0.92" />

        {/* Wagging tail fin */}
        <g className="adv-fish-tail">
          <path
            d="M30 38 L8 20 Q4 38 8 56 Z"
            fill={pal.fin}
            stroke="rgba(15, 23, 42, 0.16)"
            strokeWidth="1.2"
          />
        </g>

        {/* Plump fish body */}
        <path
          d="M26 38 C32 15, 86 12, 106 34 C110 38, 110 40, 106 44 C86 64, 32 61, 26 38 Z"
          fill={`url(#${gradId})`}
          stroke="rgba(255, 255, 255, 0.55)"
          strokeWidth="1.4"
        />

        {/* Decorative species stripes / markings */}
        {variant % 2 === 0 ? (
          <>
            <path
              d="M52 19 Q46 38 52 57"
              fill="none"
              stroke={pal.stripe}
              strokeWidth="5.5"
              strokeLinecap="round"
              opacity="0.78"
            />
            <path
              d="M71 18 Q66 38 71 57"
              fill="none"
              stroke={pal.stripe}
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.65"
            />
          </>
        ) : (
          <>
            <path
              d="M46 33 Q54 27 60 33 M58 43 Q66 37 72 43"
              fill="none"
              stroke={pal.stripe}
              strokeWidth="2.4"
              strokeLinecap="round"
              opacity="0.75"
            />
          </>
        )}

        {/* Side pectoral fin */}
        <path
          d="M64 41 Q53 47 55 53 Q66 52 69 44 Z"
          fill={pal.fin}
          opacity="0.95"
        />

        {/* Rosy cheek */}
        <circle cx="88" cy="43" r="4.2" fill="#fda4af" opacity="0.78" />

        {/* Expressive eye */}
        {isCorrect ? (
          <path
            d="M84 31 Q89 25 94 31"
            fill="none"
            stroke="#0f172a"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        ) : isWrong ? (
          <g stroke="#0f172a" strokeWidth="2.2" strokeLinecap="round">
            <line x1="85" y1="27" x2="92" y2="34" />
            <line x1="92" y1="27" x2="85" y2="34" />
          </g>
        ) : (
          <>
            <circle cx="89" cy="31" r={isAimed ? 6.2 : 5.4} fill="#ffffff" />
            <circle cx="90.8" cy="31" r={isAimed ? 3.5 : 3} fill="#0f172a" />
            <circle cx="92" cy="29.4" r="1.3" fill="#ffffff" />
          </>
        )}

        {/* Expressive mouth */}
        {isAimed ? (
          <circle
            cx="106"
            cy="39"
            r="3.4"
            fill="#7c2d12"
            stroke="#fff7ed"
            strokeWidth="1"
          />
        ) : isCorrect ? (
          <path
            d="M99 39 Q103 44 107 39"
            fill="none"
            stroke="#7c2d12"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M101 40 Q104 42 107 39"
            fill="none"
            stroke="#431407"
            strokeWidth="2"
            strokeLinecap="round"
          />
        )}

        {/* Escaping bubbles on wrong feedback */}
        {isWrong && (
          <g fill="#e0f2fe" stroke="#ffffff" strokeWidth="1.2">
            <circle cx="114" cy="26" r="4.5" />
            <circle cx="119" cy="15" r="3.2" />
            <circle cx="107" cy="16" r="2.5" />
          </g>
        )}
      </g>

      {/* Celebratory golden stars & splash drops on correct catch */}
      {isCorrect && (
        <g className="adv-sparkle-pop">
          <polygon
            fill="#fde047"
            points="18,12 20,17 25,17 21,20 22.5,25 18,22 13.5,25 15,20 11,17 16,17"
          />
          <polygon
            fill="#fde047"
            points="108,10 110,15 115,15 111,18 112.5,23 108,20 103.5,23 105,18 101,15 106,15"
          />
          <circle cx="34" cy="8" r="3" fill="#7dd3fc" />
          <circle cx="94" cy="7" r="3.2" fill="#7dd3fc" />
        </g>
      )}
    </svg>
  );
}

function PlanetSvg({
  variant,
  uid,
  isAimed,
  isCorrect,
  isWrong,
  isSolution,
}: {
  variant: number;
  uid: string;
  isAimed: boolean;
  isCorrect: boolean;
  isWrong: boolean;
  isSolution: boolean;
}) {
  const worlds = [
    {
      a: "#ffb86c",
      b: "#e0563b",
      band: "#fde68a",
      ring: "#fef08a",
      hasRing: true,
    },
    {
      a: "#38bdf8",
      b: "#1d4ed8",
      band: "#a7f3d0",
      ring: "#7dd3fc",
      hasRing: false,
    },
    {
      a: "#c084fc",
      b: "#6d28d9",
      band: "#f5d0fe",
      ring: "#e9d5ff",
      hasRing: false,
    },
    {
      a: "#34d399",
      b: "#047857",
      band: "#fde047",
      ring: "#6ee7b7",
      hasRing: true,
    },
  ];
  const w = worlds[variant % worlds.length];
  const gradId = `${uid}-planet-${variant}`;
  const clipId = `${uid}-pclip-${variant}`;

  return (
    <svg aria-hidden="true" viewBox="0 0 112 86" className="adv-planet-art">
      <defs>
        <radialGradient id={gradId} cx="36%" cy="30%" r="68%">
          <stop offset="0%" stopColor={w.a} />
          <stop offset="100%" stopColor={w.b} />
        </radialGradient>
        <clipPath id={clipId}>
          <circle cx="56" cy="44" r="26" />
        </clipPath>
      </defs>

      {/* Solution beacon pulse rings */}
      {isSolution && (
        <g>
          <circle
            cx="56"
            cy="44"
            r="36"
            fill="rgba(250, 204, 21, 0.14)"
            stroke="#fde047"
            strokeWidth="2.4"
            strokeDasharray="6 4"
          />
          <circle
            cx="56"
            cy="44"
            r="41"
            fill="none"
            stroke="#34d399"
            strokeWidth="1.5"
            opacity="0.7"
          />
        </g>
      )}

      {/* Back ring half */}
      {w.hasRing && (
        <path
          d="M14 49 A44 13 -14 0 1 98 39"
          fill="none"
          stroke={w.ring}
          strokeWidth="5"
          opacity="0.55"
          strokeLinecap="round"
        />
      )}

      {/* Main planet sphere */}
      <circle cx="56" cy="44" r="26" fill={`url(#${gradId})`} />

      {/* Clipped atmosphere bands / continents / craters */}
      <g clipPath={`url(#${clipId})`}>
        {variant % 2 === 0 ? (
          <>
            <path
              d="M24 36 Q56 28 88 38"
              fill="none"
              stroke={w.band}
              strokeWidth="5"
              opacity="0.42"
            />
            <path
              d="M24 51 Q56 44 88 53"
              fill="none"
              stroke={w.band}
              strokeWidth="3.5"
              opacity="0.34"
            />
          </>
        ) : (
          <>
            <ellipse
              cx="46"
              cy="36"
              rx="13"
              ry="6"
              fill={w.band}
              opacity="0.52"
            />
            <ellipse
              cx="68"
              cy="51"
              rx="14"
              ry="7"
              fill={w.band}
              opacity="0.45"
            />
            <circle cx="42" cy="54" r="4" fill="rgba(15, 23, 42, 0.18)" />
          </>
        )}
        {/* Specular highlight */}
        <ellipse
          cx="45"
          cy="29"
          rx="10"
          ry="5"
          transform="rotate(-22 45 29)"
          fill="#ffffff"
          opacity="0.28"
        />
      </g>

      {/* Orbiting mini-moon for non-ringed planets */}
      {!w.hasRing && (
        <circle
          cx={variant % 3 === 1 ? 88 : 23}
          cy="24"
          r="5"
          fill={w.ring}
          opacity="0.9"
        />
      )}

      {/* Front ring half */}
      {w.hasRing && (
        <path
          d="M98 39 A44 13 -14 0 1 14 49"
          fill="none"
          stroke={w.ring}
          strokeWidth="5.2"
          opacity="0.88"
          strokeLinecap="round"
        />
      )}

      {/* Aimed rotating radar reticle */}
      {isAimed && !isCorrect && !isWrong && (
        <g>
          <circle
            className="adv-reticle-spin"
            cx="56"
            cy="44"
            r="34"
            fill="none"
            stroke="#fde047"
            strokeWidth="2.2"
            strokeDasharray="8 6"
          />
          <path
            d="M21 20 H29 M21 20 V28 M91 20 H83 M91 20 V28 M21 68 H29 M21 68 V60 M91 68 H83 M91 68 V60"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Wrong planet magnetic bounce shield */}
      {isWrong && (
        <circle
          cx="56"
          cy="44"
          r="35"
          fill="rgba(244, 63, 94, 0.2)"
          stroke="#fb7185"
          strokeWidth="3"
          strokeDasharray="10 4"
        />
      )}

      {/* Correct landing celebration: shockwave, stars & golden sprout flag! */}
      {isCorrect && (
        <g>
          <circle
            className="adv-burst-ring"
            cx="56"
            cy="44"
            r="34"
            fill="none"
            stroke="#34d399"
            strokeWidth="3"
          />
          <g className="adv-sparkle-pop">
            {/* Sprout Flag planted on planet pole */}
            <line
              x1="67"
              y1="21"
              x2="73"
              y2="4"
              stroke="#fef08a"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <path
              d="M73 4 L90 9 L71 14 Z"
              fill="#10b981"
              stroke="#fde047"
              strokeWidth="1"
            />
            <polygon
              fill="#fde047"
              points="18,16 20,21 25,21 21,24 22.5,29 18,26 13.5,29 15,24 11,21 16,21"
            />
            <polygon
              fill="#fde047"
              points="95,22 97,27 102,27 98,30 99.5,35 95,32 90.5,35 92,30 88,27 93,27"
            />
            <circle cx="28" cy="10" r="2.6" fill="#6ee7b7" />
            <circle cx="88" cy="64" r="2.8" fill="#fde047" />
          </g>
        </g>
      )}
    </svg>
  );
}

function RocketSvg({
  thrust,
  bounced,
  landed,
}: {
  thrust: "idle" | "ready" | "full";
  bounced: boolean;
  landed: boolean;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 68 96" width="100%">
      {/* Thruster flames */}
      {!landed && !bounced && thrust !== "idle" && (
        <g className="adv-flame">
          <path
            d={
              thrust === "full"
                ? "M24 68 Q34 99 44 68 Z"
                : "M27 68 Q34 83 41 68 Z"
            }
            fill="#f97316"
          />
          <path
            d={
              thrust === "full"
                ? "M28 68 Q34 90 40 68 Z"
                : "M30 68 Q34 78 38 68 Z"
            }
            fill="#fde047"
          />
        </g>
      )}

      {/* Left & right aerodynamic fins */}
      <path
        d="M20 50 L8 65 L22 63 Z"
        fill="#fb7185"
        stroke="#be123c"
        strokeWidth="1.2"
      />
      <path
        d="M48 50 L60 65 L46 63 Z"
        fill="#fb7185"
        stroke="#be123c"
        strokeWidth="1.2"
      />

      {/* Engine nozzle */}
      <path d="M25 63 H43 L40 69 H28 Z" fill="#475569" />

      {/* Main rocket fuselage */}
      <path
        d="M34 8 C46 20, 49 42, 46 63 H22 C19 42, 22 20, 34 8 Z"
        fill="#f8fafc"
        stroke="#cbd5e1"
        strokeWidth="1.5"
      />

      {/* Coral nosecone */}
      <path
        d="M34 8 C40 14, 43 21, 44 26 H24 C25 21, 28 14, 34 8 Z"
        fill="#f43f5e"
      />

      {/* Porthole cockpit with cute Astronaut Sprout inside */}
      <circle
        cx="34"
        cy="41"
        r="10.5"
        fill="#0ea5e9"
        stroke="#38bdf8"
        strokeWidth="2.4"
      />
      <circle cx="34" cy="43" r="6.2" fill="#86efac" />
      {/* Sprout leaf inside helmet */}
      <path d="M34 37 Q31 33 35 33 Q37 35 34 37 Z" fill="#16a34a" />
      <circle cx="31.8" cy="42.5" r="1.1" fill="#0f172a" />
      <circle cx="36.2" cy="42.5" r="1.1" fill="#0f172a" />
      <path
        d={bounced ? "M32 46 Q34 44.5 36 46" : "M31.8 45.2 Q34 47.2 36.2 45.2"}
        fill="none"
        stroke="#0f172a"
        strokeWidth="1.3"
        strokeLinecap="round"
      />

      {/* Center stabilizer fin */}
      <rect x="32" y="54" width="4" height="10" rx="2" fill="#fb7185" />

      {/* Dizzy cartoon stars when bounced off wrong shield */}
      {bounced && (
        <g fill="#fde047">
          <polygon points="14,10 15.5,14 20,14 16.5,16.5 18,20.5 14,18 10,20.5 11.5,16.5 8,14 12.5,14" />
          <polygon points="54,12 55.5,16 60,16 56.5,18.5 58,22.5 54,20 50,22.5 51.5,18.5 48,16 52.5,16" />
        </g>
      )}
    </svg>
  );
}

/* ================= MAIN ADVENTURES COMPONENT ================= */

export function Adventures({
  mode,
  board,
  feedback,
  disabled,
  submit,
}: {
  mode: "space_launch" | "fishing";
  board: Board;
  feedback?: Feedback;
  disabled: boolean;
  submit: (i: number, answer: string) => void;
}) {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");

  const pendingIndex = board.items.findIndex((q) => !q.matched);
  const resolvedIndex = feedback?.index ?? pendingIndex;
  const activeIndex =
    resolvedIndex >= 0 && resolvedIndex < board.items.length
      ? resolvedIndex
      : 0;
  const question = board.items[activeIndex];
  const activeFeedback =
    feedback && feedback.index === activeIndex ? feedback : undefined;

  const matchedCount = board.items.filter((q) => !!q.matched).length;
  const totalCount = Math.max(1, board.items.length);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const actionTimerRef = useRef<number | null>(null);
  const skipClickRef = useRef(false);
  const dragRef = useRef<{
    down: boolean;
    moving: boolean;
    pointerId: number;
    startX: number;
    startY: number;
  }>({
    down: false,
    moving: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
  });

  const submitRef = useRef(submit);
  submitRef.current = submit;

  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 680,
    h: 320,
  });
  const [aimedIndex, setAimedIndex] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [hookPos, setHookPos] = useState<{ x: number; y: number }>(HOOK_HOME);

  // Synchronous render-time reset when question, mode, or retry state transitions
  const attemptToken = `${mode}:${activeIndex}:${activeFeedback ? "fb" : "play"}`;
  const [prevToken, setPrevToken] = useState(attemptToken);
  if (prevToken !== attemptToken) {
    setPrevToken(attemptToken);
    if (activeFeedback) {
      if (phase !== "idle") setPhase("idle");
    } else {
      setAimedIndex(null);
      setPhase("idle");
      setHookPos(HOOK_HOME);
    }
  }

  // Track stage pixel dimensions for exact 1:1 SVG line/angle geometry
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) =>
          Math.abs(prev.w - rect.width) < 1 &&
          Math.abs(prev.h - rect.height) < 1
            ? prev
            : { w: rect.width, h: rect.height },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  const hasFeedback = Boolean(activeFeedback);

  // Cancel any pending flight/reel timer on question/mode/retry change or unmount
  useEffect(() => {
    return () => {
      if (actionTimerRef.current !== null) {
        window.clearTimeout(actionTimerRef.current);
        actionTimerRef.current = null;
      }
      dragRef.current.down = false;
      dragRef.current.moving = false;
      skipClickRef.current = false;
    };
  }, [mode, activeIndex, question?.id, hasFeedback]);

  // Safety unlock if submit finished or errored without setting feedback
  useEffect(() => {
    if (phase !== "awaiting" || disabled || activeFeedback) return;
    const t = window.setTimeout(() => {
      setPhase("idle");
    }, 320);
    return () => window.clearTimeout(t);
  }, [phase, disabled, activeFeedback]);

  if (!question) return null;

  const options = question.options;
  const spots =
    mode === "fishing"
      ? getFishSpots(options.length)
      : getPlanetSpots(options.length);

  const isLocked = disabled || phase !== "idle" || !!activeFeedback;

  const feedbackAnswerIdx = activeFeedback
    ? options.indexOf(activeFeedback.answer)
    : -1;
  const effectiveTargetIdx =
    feedbackAnswerIdx >= 0 ? feedbackAnswerIdx : aimedIndex;

  function aimAt(idx: number, focusButton = false) {
    if (isLocked || idx < 0 || idx >= options.length) return;
    setAimedIndex(idx);
    if (mode === "fishing") {
      setHookPos(bitePointForFish(spots[idx], stageSize));
    }
    if (focusButton) {
      optionRefs.current[idx]?.focus();
    }
  }

  function executeAction(targetIdx: number | null = aimedIndex) {
    if (
      isLocked ||
      targetIdx === null ||
      targetIdx < 0 ||
      targetIdx >= options.length
    ) {
      return;
    }
    const chosenAnswer = options[targetIdx];
    const currentIdx = activeIndex;
    setAimedIndex(targetIdx);
    if (mode === "fishing") {
      setHookPos(bitePointForFish(spots[targetIdx], stageSize));
    }

    if (prefersReducedMotion()) {
      setPhase("awaiting");
      submitRef.current(currentIdx, chosenAnswer);
      return;
    }

    setPhase("acting");
    if (actionTimerRef.current !== null) {
      window.clearTimeout(actionTimerRef.current);
    }
    actionTimerRef.current = window.setTimeout(() => {
      actionTimerRef.current = null;
      setPhase("awaiting");
      submitRef.current(currentIdx, chosenAnswer);
    }, ACTION_MS);
  }

  function handleEntityClick(idx: number) {
    if (skipClickRef.current) {
      skipClickRef.current = false;
      return;
    }
    if (isLocked) return;
    if (aimedIndex === idx) {
      executeAction(idx);
    } else {
      aimAt(idx);
    }
  }

  function stepAim(delta: -1 | 1) {
    if (isLocked || !options.length) return;
    const next =
      aimedIndex === null
        ? delta > 0
          ? 0
          : options.length - 1
        : (aimedIndex + delta + options.length) % options.length;
    aimAt(next);
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (isLocked || !options.length) return;
    if (
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowDown"
    ) {
      e.preventDefault();
      const next = findSpatialNeighbor(spots, aimedIndex, e.key);
      aimAt(next, true);
      return;
    }
    if (/^[1-6]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < options.length) {
        e.preventDefault();
        aimAt(idx, true);
      }
      return;
    }
    if (
      (e.key === "Enter" || e.key === " ") &&
      aimedIndex !== null &&
      (e.target as HTMLElement).tagName !== "BUTTON"
    ) {
      e.preventDefault();
      executeAction(aimedIndex);
    }
  }

  function updateFromPointer(clientX: number, clientY: number) {
    const el = stageRef.current;
    if (!el || isLocked) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const nx = Math.max(8, Math.min(92, (px / rect.width) * 100));
    const ny = Math.max(23, Math.min(88, (py / rect.height) * 100));

    if (mode === "fishing") {
      let nearest = -1;
      let minDist = Infinity;
      for (let i = 0; i < spots.length; i++) {
        const bite = bitePointForFish(spots[i], {
          w: rect.width,
          h: rect.height,
        });
        const bx = (bite.x / 100) * rect.width;
        const by = (bite.y / 100) * rect.height;
        const cx = (spots[i].x / 100) * rect.width;
        const cy = (spots[i].y / 100) * rect.height;
        const d = Math.min(
          Math.hypot(px - bx, py - by),
          Math.hypot(px - cx, py - cy),
        );
        if (d < minDist) {
          minDist = d;
          nearest = i;
        }
      }
      const snapRadius = Math.min(72, Math.max(48, rect.width * 0.11));
      if (nearest >= 0 && minDist <= snapRadius) {
        const bite = bitePointForFish(spots[nearest], {
          w: rect.width,
          h: rect.height,
        });
        setAimedIndex(nearest);
        setHookPos({
          x: bite.x * 0.76 + nx * 0.24,
          y: bite.y * 0.76 + ny * 0.24,
        });
      } else {
        setAimedIndex(null);
        setHookPos({ x: nx, y: ny });
      }
    } else {
      // Space radar sweep: lock onto nearest planet within comfortable touch radius
      let nearest = -1;
      let minDist = Infinity;
      for (let i = 0; i < spots.length; i++) {
        const cx = (spots[i].x / 100) * rect.width;
        const cy = (spots[i].y / 100) * rect.height;
        const d = Math.hypot(px - cx, py - cy);
        if (d < minDist) {
          minDist = d;
          nearest = i;
        }
      }
      if (nearest >= 0 && minDist <= Math.max(76, rect.width * 0.14)) {
        setAimedIndex(nearest);
      }
    }
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (isLocked || (e.pointerType === "mouse" && e.button !== 0)) return;
    const onButton = !!(e.target as HTMLElement).closest("button");
    skipClickRef.current = false;
    dragRef.current = {
      down: true,
      moving: !onButton,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
    };
    if (!onButton) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* Synthetic pointer events without active pointerId */
      }
      updateFromPointer(e.clientX, e.clientY);
    }
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d.down || d.pointerId !== e.pointerId || isLocked) {
      return;
    }
    if (!d.moving) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 10) {
        return;
      }
      d.moving = true;
      skipClickRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* Synthetic pointer events without active pointerId */
      }
    }
    updateFromPointer(e.clientX, e.clientY);
  }

  function handlePointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current;
    if (!d.down || d.pointerId !== e.pointerId) {
      return;
    }
    const wasMoving = d.moving;
    d.down = false;
    d.moving = false;
    if (wasMoving) {
      window.setTimeout(() => {
        skipClickRef.current = false;
      }, 0);
    }
    if (mode === "fishing" && aimedIndex !== null && spots[aimedIndex]) {
      setHookPos(bitePointForFish(spots[aimedIndex], stageSize));
    }
  }

  /* ================= GEOMETRY FOR OVERLAYS & ACTORS ================= */

  const { w: sw, h: sh } = stageSize;

  // Fishing rod, line & hook pixel geometry
  const boatX = sw * 0.5;
  const boatY = Math.max(44, Math.min(58, sh * 0.165));
  const isReeling =
    mode === "fishing" && (phase === "acting" || phase === "awaiting");
  const isCaught = mode === "fishing" && !!activeFeedback?.correct;
  const isFishWrong =
    mode === "fishing" && !!activeFeedback && !activeFeedback.correct;

  const rodTipX = boatX + (isReeling ? 44 : 47);
  const rodTipY = boatY + (isReeling ? -2 : -9);

  const activeHookPct = (() => {
    if (isCaught) return { x: 50, y: 27 };
    if (
      (isReeling || isFishWrong) &&
      effectiveTargetIdx !== null &&
      spots[effectiveTargetIdx]
    ) {
      const b = bitePointForFish(spots[effectiveTargetIdx], stageSize);
      return isReeling ? { x: b.x, y: Math.max(25, b.y - 6) } : b;
    }
    return hookPos;
  })();

  const hookPxX = (activeHookPct.x / 100) * sw;
  const hookPxY = (activeHookPct.y / 100) * sh;
  const lineMidX =
    isReeling || isCaught
      ? (rodTipX + hookPxX) * 0.5
      : rodTipX * 0.38 + hookPxX * 0.62;
  const lineMidY =
    isReeling || isCaught
      ? (rodTipY + hookPxY) * 0.5
      : (rodTipY + hookPxY) * 0.5 + 14;

  // Space Launch turret, trajectory & rocket geometry
  const padPxX = (PAD_POS.x / 100) * sw;
  const padPxY = (PAD_POS.y / 100) * sh;
  const targetSpot =
    effectiveTargetIdx !== null && spots[effectiveTargetIdx]
      ? spots[effectiveTargetIdx]
      : null;
  const targetPxX = targetSpot ? (targetSpot.x / 100) * sw : padPxX;
  const targetPxY = targetSpot ? (targetSpot.y / 100) * sh : padPxY - 120;

  const aimAngleDeg = targetSpot
    ? (Math.atan2(targetPxX - padPxX, padPxY - targetPxY) * 180) / Math.PI
    : 0;

  const isSpaceFlying =
    mode === "space_launch" && (phase === "acting" || phase === "awaiting");
  const isSpaceLanded = mode === "space_launch" && !!activeFeedback?.correct;
  const isSpaceBounced =
    mode === "space_launch" && !!activeFeedback && !activeFeedback.correct;

  const rocketState = (() => {
    if (isSpaceLanded && targetSpot) {
      return {
        left: targetSpot.x,
        top: Math.max(11, targetSpot.y - 8),
        angle: 0,
        scale: 0.74,
        thrust: "idle" as const,
        cls: "is-landed",
      };
    }
    if (isSpaceBounced && targetSpot) {
      return {
        left: PAD_POS.x + (targetSpot.x - PAD_POS.x) * 0.52,
        top: PAD_POS.y + (targetSpot.y - PAD_POS.y) * 0.52,
        angle: aimAngleDeg + (aimAngleDeg >= 0 ? 28 : -28),
        scale: 0.86,
        thrust: "idle" as const,
        cls: "is-bounced",
      };
    }
    if (isSpaceFlying && targetSpot) {
      return {
        left: targetSpot.x,
        top: targetSpot.y + 3,
        angle: aimAngleDeg,
        scale: 0.88,
        thrust: "full" as const,
        cls: "is-flying",
      };
    }
    return {
      left: PAD_POS.x,
      top: PAD_POS.y - 1,
      angle: aimAngleDeg,
      scale: 1,
      thrust: targetSpot ? ("ready" as const) : ("idle" as const),
      cls: "",
    };
  })();

  /* ================= STATUS TEXT FOR BOTTOM DOCK ================= */

  const aimedOption =
    aimedIndex !== null && options[aimedIndex] !== undefined
      ? options[aimedIndex]
      : undefined;

  const statusNode = (() => {
    if (activeFeedback) {
      if (activeFeedback.correct) {
        return mode === "fishing" ? (
          <span>钓到啦！</span>
        ) : (
          <span>成功着陆！</span>
        );
      }
      return mode === "fishing" ? (
        <span>看看金色光圈</span>
      ) : (
        <span>看看发光的星球</span>
      );
    }
    if (phase !== "idle") {
      return mode === "fishing" ? (
        <span>正在收竿…</span>
      ) : (
        <span>起飞啦！</span>
      );
    }
    if (aimedOption !== undefined) {
      return mode === "fishing" ? (
        <span>
          选中 <strong>{aimedOption}</strong>
        </span>
      ) : (
        <span>
          选中 <strong>{aimedOption}</strong>
        </span>
      );
    }
    return mode === "fishing" ? (
      <span>选小鱼，再收竿</span>
    ) : (
      <span>选星球，再发射</span>
    );
  })();

  const statusModifier = activeFeedback
    ? activeFeedback.correct
      ? " adv-status--right"
      : " adv-status--wrong"
    : "";

  return (
    <div
      className={`adv-root adv-root--${mode === "fishing" ? "fishing" : "space"}`}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={stageRef}
        tabIndex={0}
        role="group"
        aria-label={
          mode === "fishing"
            ? "深海钓鱼关卡，方向键或拖动移动鱼钩，选中小鱼后收竿"
            : "星际发射关卡，选择星球瞄准后发射火箭"
        }
        className={`adv-stage adv-stage--${mode === "fishing" ? "fishing" : "space"}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {mode === "fishing" ? (
          <FishingBackdrop uid={uid} />
        ) : (
          <SpaceBackdrop
            uid={uid}
            matchedCount={matchedCount}
            totalCount={totalCount}
          />
        )}

        {/* Interactive option entities (Fish or Planets) */}
        <div className="adv-entities">
          {options.map((opt, idx) => {
            const spot = spots[idx];
            const isAimed = !activeFeedback && aimedIndex === idx;
            const isCorrectHit =
              !!activeFeedback &&
              activeFeedback.correct &&
              activeFeedback.answer === opt;
            const isWrongHit =
              !!activeFeedback &&
              !activeFeedback.correct &&
              activeFeedback.answer === opt;
            const isSolution =
              !!activeFeedback &&
              !activeFeedback.correct &&
              activeFeedback.solution === opt;
            const isDimmed =
              !!activeFeedback && !isCorrectHit && !isWrongHit && !isSolution;

            const stateClass = [
              isAimed ? "is-aimed" : "",
              isCorrectHit ? "is-right right" : "",
              isWrongHit ? "is-wrong wrong" : "",
              isSolution ? "is-solution" : "",
              isDimmed ? "is-dimmed" : "",
            ]
              .filter(Boolean)
              .join(" ");

            const dataState = isCorrectHit
              ? "right"
              : isWrongHit
                ? "wrong"
                : isSolution
                  ? "solution"
                  : isAimed
                    ? "aimed"
                    : "idle";

            return (
              <button
                key={`${idx}-${opt}`}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                disabled={isLocked}
                aria-pressed={isAimed || isCorrectHit || isWrongHit}
                data-state={dataState}
                style={{ left: `${spot.x}%`, top: `${spot.y}%` }}
                className={`adv-entity ${mode === "fishing" ? "adv-fish" : "adv-planet"}${stateClass ? " " + stateClass : ""}`}
                onClick={() => handleEntityClick(idx)}
              >
                <div
                  className={
                    mode === "fishing" ? "adv-fish-body" : "adv-planet-body"
                  }
                >
                  {mode === "fishing" ? (
                    <FishSvg
                      variant={idx}
                      uid={uid}
                      flipped={spot.dir === -1}
                      isAimed={isAimed}
                      isCorrect={isCorrectHit}
                      isWrong={isWrongHit}
                      isSolution={isSolution}
                    />
                  ) : (
                    <PlanetSvg
                      variant={idx}
                      uid={uid}
                      isAimed={isAimed}
                      isCorrect={isCorrectHit}
                      isWrong={isWrongHit}
                      isSolution={isSolution}
                    />
                  )}
                  <span className={`adv-badge ${textMetrics(opt)}`}>{opt}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Pixel-accurate foreground actor & vector mechanics overlay */}
        <svg
          aria-hidden="true"
          className="adv-overlay"
          viewBox={`0 0 ${sw} ${sh}`}
        >
          {mode === "fishing" ? (
            <>
              {/* Otter Captain & Bobbing Boat on Ocean Surface */}
              <g transform={`translate(${boatX} ${boatY})`}>
                {/* Keep-net buoys reflecting solved count */}
                {Array.from({ length: totalCount }, (_, i) => (
                  <circle
                    key={i}
                    cx={-34 + i * 10}
                    cy={14}
                    r={3.2}
                    fill={
                      i < matchedCount ? "#fde047" : "rgba(255,255,255,0.35)"
                    }
                    stroke="#0c4a6e"
                    strokeWidth="1"
                  />
                ))}

                {/* Cute Otter Captain */}
                <g transform="translate(-4 -18)">
                  {/* Sailor straw hat + Zhiya green sprout */}
                  <ellipse cx="0" cy="-9" rx="18" ry="4.5" fill="#fcd34d" />
                  <path d="M-11 -9 C-11 -20, 11 -20, 11 -9 Z" fill="#fbbf24" />
                  <path
                    d="M0 -18 Q-5 -26 1 -25 Q3 -22 0 -18 Q5 -25 8 -22 Q6 -18 0 -18 Z"
                    fill="#22c55e"
                  />
                  {/* Otter head & ears */}
                  <circle cx="-11" cy="-3" r="4" fill="#78350f" />
                  <circle cx="11" cy="-3" r="4" fill="#78350f" />
                  <ellipse cx="0" cy="2" rx="13.5" ry="11.5" fill="#92400e" />
                  <ellipse cx="0" cy="5" rx="8.5" ry="6" fill="#fef3c7" />
                  {/* Eyes & expression */}
                  {isCaught ? (
                    <g
                      fill="none"
                      stroke="#1e293b"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <path d="M-7 0 Q-4.5 -3.5 -2 0" />
                      <path d="M2 0 Q4.5 -3.5 7 0" />
                    </g>
                  ) : isFishWrong ? (
                    <g stroke="#1e293b" strokeWidth="1.8" strokeLinecap="round">
                      <circle cx="-5" cy="0" r="2.2" fill="#ffffff" />
                      <circle cx="5" cy="0" r="2.2" fill="#ffffff" />
                    </g>
                  ) : (
                    <>
                      <circle cx="-5" cy="0" r="2.1" fill="#0f172a" />
                      <circle cx="5" cy="0" r="2.1" fill="#0f172a" />
                      <circle cx="-4.3" cy="-0.7" r="0.7" fill="#ffffff" />
                      <circle cx="5.7" cy="-0.7" r="0.7" fill="#ffffff" />
                    </>
                  )}
                  <ellipse cx="0" cy="3.5" rx="2.3" ry="1.6" fill="#451a03" />
                  <circle
                    cx="-8.5"
                    cy="4"
                    r="2.3"
                    fill="#fda4af"
                    opacity="0.75"
                  />
                  <circle
                    cx="8.5"
                    cy="4"
                    r="2.3"
                    fill="#fda4af"
                    opacity="0.75"
                  />
                </g>

                {/* Wooden Boat Hull */}
                <path
                  d="M-46 -2 H46 L36 14 Q0 18 -36 14 Z"
                  fill="#c26d38"
                  stroke="#7c2d12"
                  strokeWidth="1.6"
                />
                <path
                  d="M-44 -2 H44"
                  stroke="#fde68a"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                {/* Mini lifebuoy */}
                <circle
                  cx="22"
                  cy="6"
                  r="5.2"
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth="2.8"
                />
                <circle
                  cx="22"
                  cy="6"
                  r="5.2"
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="2.8"
                  strokeDasharray="4 4.2"
                />

                {/* Flexible bamboo fishing rod */}
                <path
                  d={isReeling ? "M8 -8 Q30 -20 44 -2" : "M8 -8 Q28 -22 47 -9"}
                  fill="none"
                  stroke="#eab308"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              </g>

              {/* Dynamic curved fishing line & classic red-white bobber */}
              <path
                d={`M ${rodTipX} ${rodTipY} Q ${lineMidX} ${lineMidY} ${hookPxX} ${hookPxY - 8}`}
                fill="none"
                stroke="#e0f2fe"
                strokeWidth={isReeling ? "2.4" : "1.8"}
                opacity="0.92"
              />
              {!isCaught && (
                <g
                  transform={`translate(${rodTipX * 0.66 + hookPxX * 0.34} ${Math.max(boatY + 12, rodTipY * 0.66 + hookPxY * 0.34 + (aimedIndex !== null ? 4 : 0))})`}
                >
                  <rect
                    x="-4.5"
                    y="-7.5"
                    width="9"
                    height="15"
                    rx="4.5"
                    fill="#ffffff"
                    stroke="#0c4a6e"
                    strokeWidth="0.9"
                  />
                  <path
                    d="M-4.5 0 V-3 A4.5 4.5 0 0 1 4.5 -3 V0 Z"
                    fill="#ef4444"
                  />
                </g>
              )}

              {/* Gleaming J-Hook & Star-Bait Lure */}
              <g transform={`translate(${hookPxX} ${hookPxY})`}>
                {aimedIndex !== null && !activeFeedback && (
                  <circle
                    r="15"
                    fill="rgba(253, 224, 71, 0.16)"
                    stroke="#fde047"
                    strokeWidth="1.6"
                    strokeDasharray="4 3"
                  />
                )}
                <circle cx="0" cy="-8" r="2.5" fill="#94a3b8" />
                <path
                  d="M0 -6 V4 A5.5 5.5 0 1 1 -11 4 L-8 2.5"
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Glowing golden star-bait */}
                {!isCaught && (
                  <polygon
                    fill="#fde047"
                    stroke="#f59e0b"
                    strokeWidth="0.9"
                    points="-5,-2 -3.5,1.5 0,2 -2.8,4.2 -2,7.8 -5,5.8 -8,7.8 -7.2,4.2 -10,2 -6.5,1.5"
                  />
                )}
                {/* Surface water splash crown when fish is caught! */}
                {isCaught && (
                  <g className="adv-sparkle-pop">
                    <path
                      d="M-36 4 Q-22 -18 -12 -2 Q0 -24 12 -2 Q22 -18 36 4"
                      fill="none"
                      stroke="#bae6fd"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    />
                    <circle cx="-28" cy="-14" r="3.2" fill="#e0f2fe" />
                    <circle cx="28" cy="-14" r="3.2" fill="#e0f2fe" />
                    <circle cx="0" cy="-22" r="3.6" fill="#fde047" />
                  </g>
                )}
              </g>
            </>
          ) : (
            <>
              {/* Trajectory aiming beam from launchpad to aimed planet */}
              {targetSpot && !isSpaceLanded && (
                <line
                  className="adv-laser-line"
                  x1={padPxX}
                  y1={padPxY - 8}
                  x2={targetPxX}
                  y2={targetPxY}
                  stroke={isSpaceBounced ? "#fb7185" : "#38bdf8"}
                  strokeWidth="2.4"
                  strokeDasharray="6 6"
                  strokeLinecap="round"
                  opacity="0.82"
                />
              )}

              {/* Orbital Launchpad Gantry */}
              <g transform={`translate(${padPxX} ${padPxY + 14})`}>
                <ellipse
                  cx="0"
                  cy="4"
                  rx="44"
                  ry="11"
                  fill="#1e293b"
                  stroke={targetSpot ? "#fde047" : "#38bdf8"}
                  strokeWidth="2.2"
                />
                <ellipse
                  cx="0"
                  cy="4"
                  rx="26"
                  ry="6"
                  fill={
                    targetSpot
                      ? "rgba(251, 191, 36, 0.28)"
                      : "rgba(56, 189, 248, 0.2)"
                  }
                />
                {/* Mechanical gantry clamps (swing open when aimed/launched) */}
                <path
                  d={
                    targetSpot || isSpaceFlying
                      ? "M-26 2 L-36 -14 L-29 -16"
                      : "M-22 2 L-17 -15 L-12 -14"
                  }
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={
                    targetSpot || isSpaceFlying
                      ? "M26 2 L36 -14 L29 -16"
                      : "M22 2 L17 -15 L12 -14"
                  }
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Takeoff exhaust smoke clouds */}
                {(isSpaceFlying || isSpaceLanded) && (
                  <g fill="#e2e8f0" opacity="0.65">
                    <circle cx="-22" cy="-2" r="8" />
                    <circle cx="-10" cy="1" r="10" />
                    <circle cx="10" cy="1" r="10" />
                    <circle cx="22" cy="-2" r="8" />
                  </g>
                )}
              </g>
            </>
          )}
        </svg>

        {/* Flying / Rotating Explorer Rocket Actor (Space Launch) */}
        {mode === "space_launch" && (
          <div
            aria-hidden="true"
            className={`adv-rocket-actor${rocketState.cls ? " " + rocketState.cls : ""}`}
            style={{
              left: `${rocketState.left}%`,
              top: `${rocketState.top}%`,
              transform: `translate(-50%, -58%) rotate(${rocketState.angle}deg) scale(${rocketState.scale})`,
            }}
          >
            <RocketSvg
              thrust={rocketState.thrust}
              bounced={isSpaceBounced}
              landed={isSpaceLanded}
            />
          </div>
        )}
      </div>

      {/* Tactile Arcade Command Dock */}
      <div
        className={`adv-dock adv-dock--${mode === "fishing" ? "fishing" : "space"}`}
      >
        <div className="adv-steppers">
          <button
            type="button"
            className="adv-step-btn"
            disabled={isLocked || options.length < 2}
            aria-label={
              mode === "fishing" ? "移到上一条小鱼" : "瞄准上一颗星球"
            }
            onClick={() => stepAim(-1)}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="12 5 7 10 12 15" />
            </svg>
          </button>
          <button
            type="button"
            className="adv-step-btn"
            disabled={isLocked || options.length < 2}
            aria-label={
              mode === "fishing" ? "移到下一条小鱼" : "瞄准下一颗星球"
            }
            onClick={() => stepAim(1)}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="8 5 13 10 8 15" />
            </svg>
          </button>
        </div>

        <div className={`adv-status${statusModifier}`} aria-live="polite">
          {statusNode}
        </div>

        <button
          type="button"
          disabled={isLocked || aimedIndex === null}
          className={`adv-trigger${mode === "space_launch" ? " adv-trigger--space" : ""}${aimedIndex !== null && !isLocked ? " is-ready" : ""}`}
          onClick={() => executeAction(aimedIndex)}
        >
          {mode === "fishing" ? (
            <>
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="4" r="2" />
                <path d="M12 6 v7 a3.5 3.5 0 0 1 -7 0 l2 -1" />
              </svg>
              <span>收竿</span>
            </>
          ) : (
            <>
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M10 2 C14 6 15 10 14 14 H6 C5 10 6 6 10 2 Z" />
                <path d="M6 12 L3 15 H7 M14 12 L17 15 H13" />
                <path d="M8.5 14 L10 18 L11.5 14" />
              </svg>
              <span>发射</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
