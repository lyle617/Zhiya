export type AdventureMode = "space_launch" | "fishing";
export type AdventurePhase = "idle" | "acting" | "awaiting";

export type Spot = {
  x: number;
  y: number;
  dir: 1 | -1;
};

export type StageSize = {
  w: number;
  h: number;
};

export type EntityVisualState =
  | "idle"
  | "aimed"
  | "right"
  | "wrong"
  | "solution"
  | "dimmed";

export type AdventureEntityItem = {
  index: number;
  label: string;
  spot: Spot;
  state: EntityVisualState;
};

export type AdventureSceneSnapshot = {
  mode: AdventureMode;
  questionKey: string;
  stageSize: StageSize;
  reducedMotion: boolean;
  phase: AdventurePhase;
  aimedIndex: number | null;
  effectiveTargetIndex: number | null;
  hookPct: { x: number; y: number };
  matchedCount: number;
  totalCount: number;
  feedbackState: "none" | "correct" | "wrong";
  entities: AdventureEntityItem[];
};

export type EntityArtMetrics = {
  artW: number;
  artH: number;
  artCenterOffsetY: number;
};

export const HOOK_HOME = { x: 50, y: 29 };
export const CAUGHT_FISH_PCT = { x: 50, y: 37 };
export const PAD_POS = { x: 50, y: 84 };
export const ACTION_MS = 260;

const PINYIN_RE = /[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export function textMetrics(label: string): string {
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

export function getEntityArtMetrics(
  mode: AdventureMode,
  stageSize: StageSize,
): EntityArtMetrics {
  const { w, h } = stageSize;
  const isCompactWidth = w <= 560;
  const isShortLandscape = h <= 272 && w > h * 1.35;

  if (mode === "fishing") {
    const rawW = isCompactWidth
      ? Math.min(88, Math.max(66, w * 0.205))
      : Math.min(106, Math.max(78, w * 0.145));
    const artW = Math.round(isShortLandscape ? Math.min(rawW, 84) : rawW);
    const artH = Math.round((artW * 76) / 124);
    return {
      artW,
      artH,
      artCenterOffsetY: -11,
    };
  }

  const rawW = isCompactWidth
    ? Math.min(76, Math.max(58, w * 0.178))
    : Math.min(92, Math.max(68, w * 0.128));
  const artW = Math.round(isShortLandscape ? Math.min(rawW, 74) : rawW);
  const artH = Math.round((artW * 86) / 112);
  return {
    artW,
    artH,
    artCenterOffsetY: -11,
  };
}

export function getWaterLineY(stageHeight: number): number {
  return Math.max(52, Math.min(68, stageHeight * 0.192));
}

export function getBoatAnchor(stageSize: StageSize): { x: number; y: number } {
  const waterY = getWaterLineY(stageSize.h);
  return {
    x: stageSize.w * 0.5,
    y: waterY - 7,
  };
}

export function getFishSpots(count: number, stageSize?: StageSize): Spot[] {
  const narrow = !!stageSize && stageSize.w <= 400;
  const xLeft = narrow ? 25 : 26;
  const xRight = narrow ? 75 : 74;

  if (count <= 1) return [{ x: 50, y: 57, dir: 1 }];
  if (count === 2)
    return [
      { x: xLeft, y: 54, dir: 1 },
      { x: xRight, y: 57, dir: -1 },
    ];
  if (count === 3)
    return [
      { x: xLeft - 1, y: 45, dir: 1 },
      { x: xRight + 1, y: 47, dir: -1 },
      { x: 50, y: 74, dir: 1 },
    ];
  if (count === 4)
    return [
      { x: xLeft, y: 41, dir: 1 },
      { x: xRight, y: 41, dir: -1 },
      { x: xLeft + 1, y: 76, dir: 1 },
      { x: xRight - 1, y: 76, dir: -1 },
    ];
  if (count === 5)
    return [
      { x: xLeft - 2, y: 40, dir: 1 },
      { x: xRight + 2, y: 41, dir: -1 },
      { x: 50, y: 60, dir: 1 },
      { x: xLeft - 1, y: 77, dir: 1 },
      { x: xRight + 1, y: 77, dir: -1 },
    ];
  return Array.from({ length: count }, (_, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const totalRows = Math.ceil(count / 2);
    const y = 39 + (row * 37) / Math.max(1, totalRows - 1) + col * 1.5;
    return {
      x: col === 0 ? xLeft - 1 : xRight + 1,
      y: Math.min(78, y),
      dir: col === 0 ? 1 : -1,
    };
  });
}

export function getPlanetSpots(count: number, stageSize?: StageSize): Spot[] {
  const narrow = !!stageSize && stageSize.w <= 400;
  const sideOuter = narrow ? 24 : 23;

  if (count <= 1) return [{ x: 50, y: 31, dir: 1 }];
  if (count === 2)
    return [
      { x: 27, y: 37, dir: 1 },
      { x: 73, y: 37, dir: -1 },
    ];
  if (count === 3)
    return [
      { x: sideOuter, y: 48, dir: 1 },
      { x: 50, y: 24, dir: 1 },
      { x: 100 - sideOuter, y: 48, dir: -1 },
    ];
  if (count === 4)
    return [
      { x: 26, y: 25, dir: 1 },
      { x: 74, y: 25, dir: -1 },
      { x: sideOuter, y: 63, dir: 1 },
      { x: 100 - sideOuter, y: 63, dir: -1 },
    ];
  if (count === 5)
    return [
      { x: 24, y: 25, dir: 1 },
      { x: 50, y: 21, dir: 1 },
      { x: 76, y: 25, dir: -1 },
      { x: 21, y: 57, dir: 1 },
      { x: 79, y: 57, dir: -1 },
    ];
  return Array.from({ length: count }, (_, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const totalRows = Math.ceil(count / 2);
    const y = 23 + (row * 41) / Math.max(1, totalRows - 1);
    return {
      x: col === 0 ? sideOuter : 100 - sideOuter,
      y: Math.min(65, y),
      dir: col === 0 ? 1 : -1,
    };
  });
}

export function bitePointForFish(
  spot: Spot,
  stageSize: StageSize,
): { x: number; y: number } {
  const metrics = getEntityArtMetrics("fishing", stageSize);
  const mouthOffsetPx = metrics.artW * 0.37;
  const x =
    spot.x + (spot.dir * mouthOffsetPx * 100) / Math.max(240, stageSize.w);
  const y =
    spot.y +
    ((metrics.artCenterOffsetY - 2) * 100) / Math.max(220, stageSize.h);
  return {
    x: Math.max(10, Math.min(90, x)),
    y: Math.max(25, Math.min(85, y)),
  };
}

export function findSpatialNeighbor(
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
