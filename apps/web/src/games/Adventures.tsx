import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Board, Feedback } from "./MatchPairs";
import {
  ACTION_MS,
  CAUGHT_FISH_PCT,
  HOOK_HOME,
  PAD_POS,
  bitePointForFish,
  findSpatialNeighbor,
  getBoatAnchor,
  getEntityArtMetrics,
  getFishSpots,
  getPlanetSpots,
  prefersReducedMotion,
  textMetrics,
  type AdventureEntityItem,
  type AdventurePhase,
  type AdventureSceneSnapshot,
  type EntityVisualState,
  type StageSize,
} from "./AdventureLayout";
import {
  mountAdventurePhaser,
  type AdventurePhaserController,
} from "./AdventurePhaserScene";
import "./adventures.css";

/* ================= PRE-BOOT FALLBACK SVG (ZERO-BLANK GUARANTEE) ================= */

function FallbackFishingBackdrop({ uid }: { uid: string }) {
  return (
    <svg
      aria-hidden="true"
      className="adv-backdrop"
      viewBox="0 0 800 360"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`${uid}-sand`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e6f8c" />
          <stop offset="100%" stopColor="#164e68" />
        </linearGradient>
      </defs>
      <circle cx="676" cy="30" r="19" fill="#fde047" opacity="0.92" />
      <path
        fill="#62cef0"
        opacity="0.7"
        d="M-30 62 Q55 50 140 62 T310 62 T480 62 T650 62 T830 62 V84 H-30 Z"
      />
      <path
        fill="#26a9d8"
        d="M-30 68 Q65 57 160 68 T350 68 T540 68 T730 68 T840 68 V88 H-30 Z"
      />
      <path
        fill={`url(#${uid}-sand)`}
        d="M0 322 Q150 302 315 320 T635 314 T800 324 V360 H0 Z"
      />
    </svg>
  );
}

function FallbackSpaceBackdrop({
  uid,
  matchedCount,
  totalCount,
}: {
  uid: string;
  matchedCount: number;
  totalCount: number;
}) {
  const nodes = Array.from({ length: totalCount }, (_, i) => {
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
          <stop offset="100%" stopColor="#0d1638" />
        </linearGradient>
      </defs>
      {nodes.map((n, i) => (
        <circle
          key={i}
          cx={n.x}
          cy={n.y}
          r={n.lit ? 5 : 3}
          fill={n.lit ? "#fde047" : "#475569"}
        />
      ))}
      <path
        fill={`url(#${uid}-horizon)`}
        d="M-20 326 Q400 264 820 326 V365 H-20 Z"
      />
    </svg>
  );
}

function FallbackFishSvg({
  variant,
  flipped,
}: {
  variant: number;
  flipped: boolean;
}) {
  const colors = ["#ff9e44", "#34d399", "#a78bfa", "#fde047"];
  const bodyColor = colors[variant % colors.length];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 124 76"
      className={`adv-fish-art${flipped ? " adv-fish--flip" : ""}`}
    >
      <g transform={flipped ? "translate(124 0) scale(-1 1)" : undefined}>
        <path d="M30 38 L8 20 Q4 38 8 56 Z" fill="#fde047" />
        <path
          d="M26 38 C32 15, 86 12, 106 34 C110 38, 110 40, 106 44 C86 64, 32 61, 26 38 Z"
          fill={bodyColor}
          stroke="rgba(255,255,255,0.55)"
          strokeWidth="1.4"
        />
        <circle cx="89" cy="31" r="5.2" fill="#ffffff" />
        <circle cx="90.8" cy="31" r="2.9" fill="#0f172a" />
      </g>
    </svg>
  );
}

function FallbackPlanetSvg({ variant }: { variant: number }) {
  const colors = ["#f97316", "#38bdf8", "#a855f7", "#10b981"];
  return (
    <svg aria-hidden="true" viewBox="0 0 112 86" className="adv-planet-art">
      <circle cx="56" cy="44" r="26" fill={colors[variant % colors.length]} />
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
  const phaserHostRef = useRef<HTMLDivElement | null>(null);
  const phaserCtrlRef = useRef<AdventurePhaserController | null>(null);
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

  const [stageSize, setStageSize] = useState<StageSize>({
    w: 680,
    h: 320,
  });
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    prefersReducedMotion(),
  );
  const [phaserReady, setPhaserReady] = useState(false);
  const [aimedIndex, setAimedIndex] = useState<number | null>(null);
  const [phase, setPhase] = useState<AdventurePhase>("idle");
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

  // Subscribe to OS reduced-motion changes live
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Track stage pixel dimensions across resize and portrait/landscape switches
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const nw = Math.round(rect.width);
      const nh = Math.round(rect.height);
      if (nw > 0 && nh > 0) {
        setStageSize((prev) =>
          prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh },
        );
      }
    };
    measure();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [mode, Boolean(question)]);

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

  const options = question?.options ?? [];
  const spots =
    mode === "fishing"
      ? getFishSpots(options.length, stageSize)
      : getPlanetSpots(options.length, stageSize);

  const isLocked = disabled || phase !== "idle" || !!activeFeedback;

  const feedbackAnswerIdx = activeFeedback
    ? options.indexOf(activeFeedback.answer)
    : -1;
  const effectiveTargetIdx =
    feedbackAnswerIdx >= 0 ? feedbackAnswerIdx : aimedIndex;

  const entityItems: AdventureEntityItem[] = options.map((opt, idx) => {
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

    const state: EntityVisualState = isCorrectHit
      ? "right"
      : isWrongHit
        ? "wrong"
        : isSolution
          ? "solution"
          : isDimmed
            ? "dimmed"
            : isAimed
              ? "aimed"
              : "idle";

    return {
      index: idx,
      label: opt,
      spot: spots[idx],
      state,
    };
  });

  const sceneSnapshot: AdventureSceneSnapshot = {
    mode,
    questionKey: `${mode}:${activeIndex}:${question?.id ?? "none"}`,
    stageSize,
    reducedMotion,
    phase,
    aimedIndex,
    effectiveTargetIndex: effectiveTargetIdx,
    hookPct: hookPos,
    matchedCount,
    totalCount,
    feedbackState: activeFeedback
      ? activeFeedback.correct
        ? "correct"
        : "wrong"
      : "none",
    entities: entityItems,
  };

  const snapshotRef = useRef(sceneSnapshot);
  snapshotRef.current = sceneSnapshot;

  // Dynamically import Phaser 3 and mount Phaser.CANVAS scene with clean async teardown
  const hasQuestion = Boolean(question);
  useEffect(() => {
    if (!hasQuestion) return;
    const host = phaserHostRef.current;
    if (!host) return;

    let cancelled = false;
    setPhaserReady(false);

    void mountAdventurePhaser(host, snapshotRef.current, () => {
      if (!cancelled) {
        setPhaserReady(true);
      }
    }).then((ctrl) => {
      if (!ctrl) return;
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      phaserCtrlRef.current = ctrl;
      ctrl.updateSnapshot(snapshotRef.current);
    });

    return () => {
      cancelled = true;
      const ctrl = phaserCtrlRef.current;
      phaserCtrlRef.current = null;
      ctrl?.destroy();
      setPhaserReady(false);
    };
  }, [hasQuestion]);

  // Synchronously push state & pointer updates to Phaser 3 Scene
  useEffect(() => {
    phaserCtrlRef.current?.updateSnapshot(sceneSnapshot);
  });

  if (!question) return null;

  const artMetrics = getEntityArtMetrics(mode, stageSize);
  const stageStyle = {
    "--adv-art-w": `${artMetrics.artW}px`,
    "--adv-art-h": `${artMetrics.artH}px`,
  } as CSSProperties;

  function pushImmediateHook(
    nextAimed: number | null,
    nextHook: { x: number; y: number },
  ) {
    phaserCtrlRef.current?.updateSnapshot({
      ...snapshotRef.current,
      aimedIndex: nextAimed,
      effectiveTargetIndex:
        feedbackAnswerIdx >= 0 ? feedbackAnswerIdx : nextAimed,
      hookPct: nextHook,
    });
  }

  function aimAt(idx: number, focusButton = false) {
    if (isLocked || idx < 0 || idx >= options.length) return;
    setAimedIndex(idx);
    if (mode === "fishing") {
      const nextHook = bitePointForFish(spots[idx], stageSize);
      setHookPos(nextHook);
      pushImmediateHook(idx, nextHook);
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
      const nextHook = bitePointForFish(spots[targetIdx], stageSize);
      setHookPos(nextHook);
    }

    if (reducedMotion || prefersReducedMotion()) {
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
      const curSize = { w: rect.width, h: rect.height };
      for (let i = 0; i < spots.length; i++) {
        const bite = bitePointForFish(spots[i], curSize);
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
      const snapRadius = Math.min(74, Math.max(48, rect.width * 0.115));
      if (nearest >= 0 && minDist <= snapRadius) {
        const bite = bitePointForFish(spots[nearest], curSize);
        const nextHook = {
          x: bite.x * 0.76 + nx * 0.24,
          y: bite.y * 0.76 + ny * 0.24,
        };
        setAimedIndex(nearest);
        setHookPos(nextHook);
        pushImmediateHook(nearest, nextHook);
      } else {
        const nextHook = { x: nx, y: ny };
        setAimedIndex(null);
        setHookPos(nextHook);
        pushImmediateHook(null, nextHook);
      }
    } else {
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
      if (nearest >= 0 && minDist <= Math.max(76, rect.width * 0.145)) {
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
      const snapped = bitePointForFish(spots[aimedIndex], stageSize);
      setHookPos(snapped);
      pushImmediateHook(aimedIndex, snapped);
    }
  }

  /* ================= FALLBACK OVERLAY GEOMETRY (PRE-PHASER FRAME) ================= */

  const { w: sw, h: sh } = stageSize;
  const boatAnchor = getBoatAnchor(stageSize);
  const rodTipX = boatAnchor.x + 47;
  const rodTipY = boatAnchor.y - 9;
  const hookPxX = (hookPos.x / 100) * sw;
  const hookPxY = (hookPos.y / 100) * sh;
  const padPxX = (PAD_POS.x / 100) * sw;
  const padPxY = (PAD_POS.y / 100) * sh;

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
      return (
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
        data-engine={phaserReady ? "phaser" : "booting"}
        style={stageStyle}
        aria-label={
          mode === "fishing"
            ? "深海钓鱼关卡，方向键或拖动移动鱼钩，选中小鱼后收竿"
            : "星际发射关卡，选择星球瞄准后发射火箭"
        }
        className={`adv-stage adv-stage--${mode === "fishing" ? "fishing" : "space"}${phaserReady ? " is-phaser-ready" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {/* Phaser 3 (Phaser.CANVAS) primary game stage */}
        <div
          ref={phaserHostRef}
          aria-hidden="true"
          className="adv-phaser-host"
        />

        {/* Instant pre-Phaser fallback backdrop so initial async frame is never blank */}
        {!phaserReady &&
          (mode === "fishing" ? (
            <FallbackFishingBackdrop uid={uid} />
          ) : (
            <FallbackSpaceBackdrop
              uid={uid}
              matchedCount={matchedCount}
              totalCount={totalCount}
            />
          ))}

        {/* Accessible interactive option buttons & non-occluded Chinese/Math/Pinyin badges */}
        <div className="adv-entities">
          {entityItems.map((item) => {
            const { index: idx, label: opt, spot, state } = item;
            const isAimed = state === "aimed";
            const isCorrectHit = state === "right";
            const isWrongHit = state === "wrong";
            const isSolution = state === "solution";
            const isDimmed = state === "dimmed";

            const stateClass = [
              isAimed ? "is-aimed" : "",
              isCorrectHit ? "is-right right" : "",
              isWrongHit ? "is-wrong wrong" : "",
              isSolution ? "is-solution" : "",
              isDimmed ? "is-dimmed" : "",
            ]
              .filter(Boolean)
              .join(" ");

            const dataState =
              state === "dimmed" ? "idle" : state;

            const posX =
              mode === "fishing" && isCorrectHit ? CAUGHT_FISH_PCT.x : spot.x;
            const posY =
              mode === "fishing" && isCorrectHit ? CAUGHT_FISH_PCT.y : spot.y;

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
                style={{ left: `${posX}%`, top: `${posY}%` }}
                className={`adv-entity ${mode === "fishing" ? "adv-fish" : "adv-planet"}${stateClass ? " " + stateClass : ""}`}
                onClick={() => handleEntityClick(idx)}
              >
                <div
                  className={
                    mode === "fishing" ? "adv-fish-body" : "adv-planet-body"
                  }
                >
                  {phaserReady ? (
                    <span
                      aria-hidden="true"
                      className="adv-entity-art-slot"
                    />
                  ) : mode === "fishing" ? (
                    <FallbackFishSvg
                      variant={idx}
                      flipped={spot.dir === -1}
                    />
                  ) : (
                    <FallbackPlanetSvg variant={idx} />
                  )}
                  <span className={`adv-badge ${textMetrics(opt)}`}>{opt}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Pre-Phaser fallback actor overlay during async import */}
        {!phaserReady && (
          <svg
            aria-hidden="true"
            className="adv-overlay"
            viewBox={`0 0 ${sw} ${sh}`}
          >
            {mode === "fishing" ? (
              <>
                <path
                  d={`M ${boatAnchor.x - 44} ${boatAnchor.y - 2} H ${boatAnchor.x + 44} L ${boatAnchor.x + 34} ${boatAnchor.y + 13} H ${boatAnchor.x - 34} Z`}
                  fill="#c26d38"
                />
                <path
                  d={`M ${rodTipX} ${rodTipY} Q ${(rodTipX + hookPxX) * 0.5} ${(rodTipY + hookPxY) * 0.5 + 14} ${hookPxX} ${hookPxY - 8}`}
                  fill="none"
                  stroke="#e0f2fe"
                  strokeWidth="1.8"
                />
              </>
            ) : (
              <ellipse
                cx={padPxX}
                cy={padPxY + 18}
                rx="42"
                ry="10"
                fill="#1e293b"
                stroke="#38bdf8"
                strokeWidth="2"
              />
            )}
          </svg>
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
