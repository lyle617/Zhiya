import type PhaserTypes from "phaser";
import {
  CAUGHT_FISH_PCT,
  HOOK_HOME,
  PAD_POS,
  bitePointForFish,
  getBoatAnchor,
  getEntityArtMetrics,
  getWaterLineY,
  type AdventureMode,
  type AdventureSceneSnapshot,
  type EntityVisualState,
} from "./AdventureLayout";
import {
  FISH_PALETTES,
  PLANET_WORLDS,
  ensureAdventureTextures,
  type FishExpr,
  type OtterExpr,
} from "./AdventureArt";

type PhaserNS = typeof PhaserTypes;

export type AdventurePhaserController = {
  updateSnapshot: (snapshot: AdventureSceneSnapshot) => void;
  destroy: () => void;
};

type MinnowActor = {
  sprite: PhaserTypes.GameObjects.Image;
  band: "surface" | "deep";
  baseX: number;
  baseYRatio: number;
  speed: number;
  dir: 1 | -1;
  phase: number;
  scale: number;
  scareVx: number;
  scareVy: number;
};

type SurfaceRipple = {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxRadius: number;
};

type FishActorNode = {
  container: PhaserTypes.GameObjects.Container;
  halo: PhaserTypes.GameObjects.Graphics;
  tail: PhaserTypes.GameObjects.Image;
  body: PhaserTypes.GameObjects.Image;
  variant: number;
  expr: FishExpr;
  flipped: boolean;
  curX: number;
  curY: number;
  initialized: boolean;
  leapT: number;
  wrongShakeT: number;
};

type PlanetActorNode = {
  container: PhaserTypes.GameObjects.Container;
  backFx: PhaserTypes.GameObjects.Graphics;
  ringBack?: PhaserTypes.GameObjects.Image;
  moonBack?: PhaserTypes.GameObjects.Image;
  core: PhaserTypes.GameObjects.Image;
  moonFront?: PhaserTypes.GameObjects.Image;
  ringFront?: PhaserTypes.GameObjects.Image;
  flag: PhaserTypes.GameObjects.Image;
  frontFx: PhaserTypes.GameObjects.Graphics;
  variant: number;
  hasRing: boolean;
  shockwaveT: number;
  wrongPulseT: number;
  flagPopT: number;
};

type StarDatum = {
  rx: number;
  ry: number;
  r: number;
  speed: number;
  phase: number;
  diamond?: boolean;
};

const SPACE_STARS: StarDatum[] = [
  { rx: 0.07, ry: 0.11, r: 2.1, speed: 1.9, phase: 0.2 },
  { rx: 0.16, ry: 0.21, r: 1.5, speed: 1.4, phase: 1.3 },
  { rx: 0.24, ry: 0.08, r: 2.3, speed: 2.3, phase: 2.5 },
  { rx: 0.36, ry: 0.16, r: 1.7, speed: 1.8, phase: 0.8 },
  { rx: 0.42, ry: 0.41, r: 1.5, speed: 1.3, phase: 3.1 },
  { rx: 0.58, ry: 0.42, r: 1.8, speed: 2.1, phase: 1.9 },
  { rx: 0.65, ry: 0.13, r: 2.2, speed: 1.7, phase: 0.4 },
  { rx: 0.77, ry: 0.09, r: 1.6, speed: 1.5, phase: 2.7 },
  { rx: 0.87, ry: 0.18, r: 2.4, speed: 2.4, phase: 1.1 },
  { rx: 0.93, ry: 0.34, r: 1.8, speed: 1.8, phase: 3.7 },
  { rx: 0.09, ry: 0.45, r: 1.9, speed: 2.2, phase: 2.1 },
  { rx: 0.11, ry: 0.68, r: 1.6, speed: 1.4, phase: 0.9 },
  { rx: 0.89, ry: 0.64, r: 2.0, speed: 1.9, phase: 2.9 },
  { rx: 0.5, ry: 0.54, r: 1.5, speed: 1.6, phase: 1.6 },
  { rx: 0.31, ry: 0.33, r: 1.4, speed: 2.0, phase: 4.2 },
  { rx: 0.71, ry: 0.36, r: 1.5, speed: 1.5, phase: 5.0 },
  { rx: 0.13, ry: 0.31, r: 1.0, speed: 2.2, phase: 0.6, diamond: true },
  { rx: 0.84, ry: 0.33, r: 1.1, speed: 1.9, phase: 2.0, diamond: true },
  { rx: 0.44, ry: 0.23, r: 0.85, speed: 2.4, phase: 3.4, diamond: true },
  { rx: 0.57, ry: 0.25, r: 0.92, speed: 2.1, phase: 1.5, diamond: true },
];

async function loadPhaser(): Promise<PhaserNS> {
  const mod = (await import("phaser")) as PhaserNS & { default?: PhaserNS };
  return mod.Game ? mod : (mod.default as PhaserNS);
}

function getDpr(): number {
  if (typeof window === "undefined") return 1;
  return (window.devicePixelRatio || 1) >= 1.5 ? 2 : 1;
}

function drawDashedCircle(
  g: PhaserTypes.GameObjects.Graphics,
  cx: number,
  cy: number,
  radius: number,
  segments: number,
  dashRatio: number,
  rotationRad: number,
): void {
  const step = (Math.PI * 2) / segments;
  const arcLen = step * dashRatio;
  for (let i = 0; i < segments; i++) {
    const a0 = rotationRad + i * step;
    g.beginPath();
    g.arc(cx, cy, radius, a0, a0 + arcLen, false);
    g.strokePath();
  }
}

function drawDashedQuadratic(
  g: PhaserTypes.GameObjects.Graphics,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  dashPx: number,
  gapPx: number,
  phaseOffsetPx: number,
): void {
  const approxLen =
    Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy);
  const steps = Math.max(24, Math.min(90, Math.ceil(approxLen / 4)));
  const pts: { x: number; y: number; d: number }[] = [];
  let total = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    if (i > 0) {
      total += Math.hypot(x - pts[i - 1].x, y - pts[i - 1].y);
    }
    pts.push({ x, y, d: total });
  }
  const cycle = dashPx + gapPx;
  let penDown = false;
  g.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const mod = (((p.d - phaseOffsetPx) % cycle) + cycle) % cycle;
    const shouldDraw = mod <= dashPx;
    if (shouldDraw) {
      if (!penDown) {
        g.moveTo(p.x, p.y);
        penDown = true;
      } else {
        g.lineTo(p.x, p.y);
      }
    } else if (penDown) {
      penDown = false;
    }
  }
  g.strokePath();
}

export async function mountAdventurePhaser(
  host: HTMLElement,
  initialSnapshot: AdventureSceneSnapshot,
  onReady: () => void,
): Promise<AdventurePhaserController | null> {
  let disposed = false;
  let latestSnapshot = initialSnapshot;

  let Phaser: PhaserNS;
  try {
    Phaser = await loadPhaser();
  } catch {
    return null;
  }
  if (disposed || !host.isConnected) {
    return null;
  }

  class AdventureScene extends Phaser.Scene {
    private dpr = getDpr();
    private snap: AdventureSceneSnapshot = latestSnapshot;
    private prevQuestionKey = "";
    private prevMode: AdventureMode | null = null;
    private prevFeedbackState: "none" | "correct" | "wrong" = "none";
    private prevPhase = latestSnapshot.phase;
    private prevAimedIndex: number | null = latestSnapshot.aimedIndex;

    // Graphics & container layers
    private bgGraphics!: PhaserTypes.GameObjects.Graphics;
    private midGraphics!: PhaserTypes.GameObjects.Graphics;
    private waveFrontGraphics!: PhaserTypes.GameObjects.Graphics;
    private lineGraphics!: PhaserTypes.GameObjects.Graphics;
    private hookGraphics!: PhaserTypes.GameObjects.Graphics;
    private spaceOverlayGraphics!: PhaserTypes.GameObjects.Graphics;

    // Fishing actors
    private fishingRoot!: PhaserTypes.GameObjects.Container;
    private boatContainer!: PhaserTypes.GameObjects.Container;
    private boatSprite!: PhaserTypes.GameObjects.Image;
    private boatOverlayGraphics!: PhaserTypes.GameObjects.Graphics;
    private bobberSprite!: PhaserTypes.GameObjects.Image;
    private minnows: MinnowActor[] = [];
    private fishNodes: FishActorNode[] = [];
    private ripples: SurfaceRipple[] = [];

    private hookWorldX = 0;
    private hookWorldY = 0;
    private hookVelX = 0;
    private hookVelY = 0;
    private hookReady = false;
    private bubbleEmitCarry = 0;

    // Space actors
    private spaceRoot!: PhaserTypes.GameObjects.Container;
    private planetNodes: PlanetActorNode[] = [];
    private rocketContainer!: PhaserTypes.GameObjects.Container;
    private rocketFlameGraphics!: PhaserTypes.GameObjects.Graphics;
    private rocketSprite!: PhaserTypes.GameObjects.Image;
    private rocketFxGraphics!: PhaserTypes.GameObjects.Graphics;

    private clampOpen = 0;
    private flightProgress = 0;
    private rocketX = 0;
    private rocketY = 0;
    private rocketAngleDeg = 0;
    private rocketScale = 1;
    private rocketReady = false;
    private trailEmitCarry = 0;
    private cometTimer = 2.4;
    private cometActive = false;
    private cometX = 0;
    private cometY = 0;

    // Particle emitters
    private ambientBubbleEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;
    private burstBubbleEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;
    private splashDropletEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;
    private celebrationStarEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;
    private rocketSmokeEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;
    private rocketFlameEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;
    private stardustEmitter!: PhaserTypes.GameObjects.Particles.ParticleEmitter;

    private isCreated = false;

    constructor() {
      super({ key: "AdventureScene" });
    }

    create(): void {
      this.dpr = getDpr();
      ensureAdventureTextures(this, this.dpr);
      this.applyCameraViewport(this.snap.stageSize.w, this.snap.stageSize.h);

      this.bgGraphics = this.add.graphics().setDepth(0);
      this.midGraphics = this.add.graphics().setDepth(12);

      this.fishingRoot = this.add.container(0, 0).setDepth(30);
      this.spaceRoot = this.add.container(0, 0).setDepth(30);

      // Ambient & burst particle emitters
      this.ambientBubbleEmitter = this.add
        .particles(0, 0, "adv-part-bubble", {
          speedY: { min: -44, max: -24 },
          speedX: { min: -9, max: 9 },
          scale: {
            start: 0.36 / this.dpr,
            end: 0.68 / this.dpr,
          },
          alpha: { start: 0.72, end: 0 },
          lifespan: { min: 2600, max: 4200 },
          emitting: false,
        })
        .setDepth(16);

      this.burstBubbleEmitter = this.add
        .particles(0, 0, "adv-part-bubble", {
          speed: { min: 28, max: 105 },
          angle: { min: 195, max: 345 },
          gravityY: -55,
          scale: {
            start: 0.62 / this.dpr,
            end: 0.18 / this.dpr,
          },
          alpha: { start: 0.92, end: 0 },
          lifespan: { min: 450, max: 880 },
          emitting: false,
        })
        .setDepth(48);

      this.splashDropletEmitter = this.add
        .particles(0, 0, "adv-part-droplet", {
          speed: { min: 65, max: 175 },
          angle: { min: 205, max: 335 },
          gravityY: 360,
          rotate: { min: -35, max: 35 },
          scale: {
            start: 0.75 / this.dpr,
            end: 0.22 / this.dpr,
          },
          alpha: { start: 0.96, end: 0.1 },
          lifespan: { min: 420, max: 760 },
          emitting: false,
        })
        .setDepth(52);

      this.celebrationStarEmitter = this.add
        .particles(0, 0, "adv-part-star", {
          speed: { min: 55, max: 165 },
          angle: { min: 0, max: 360 },
          gravityY: 95,
          rotate: { min: -180, max: 180 },
          scale: {
            start: 0.86 / this.dpr,
            end: 0.15 / this.dpr,
          },
          alpha: { start: 1, end: 0 },
          lifespan: { min: 540, max: 920 },
          emitting: false,
        })
        .setDepth(56);

      this.rocketSmokeEmitter = this.add
        .particles(0, 0, "adv-part-smoke", {
          speedX: { min: -75, max: 75 },
          speedY: { min: -28, max: 22 },
          scale: {
            start: 0.48 / this.dpr,
            end: 1.25 / this.dpr,
          },
          alpha: { start: 0.78, end: 0 },
          lifespan: { min: 460, max: 820 },
          emitting: false,
        })
        .setDepth(34);

      this.rocketFlameEmitter = this.add
        .particles(0, 0, "adv-part-flame", {
          speed: { min: 18, max: 62 },
          scale: {
            start: 0.78 / this.dpr,
            end: 0.12 / this.dpr,
          },
          alpha: { start: 0.92, end: 0 },
          blendMode: Phaser.BlendModes.ADD,
          lifespan: { min: 220, max: 420 },
          emitting: false,
        })
        .setDepth(41);

      this.stardustEmitter = this.add
        .particles(0, 0, "adv-part-spark", {
          speed: { min: 35, max: 145 },
          angle: { min: 0, max: 360 },
          rotate: { min: -90, max: 90 },
          scale: {
            start: 0.92 / this.dpr,
            end: 0.12 / this.dpr,
          },
          alpha: { start: 1, end: 0 },
          blendMode: Phaser.BlendModes.ADD,
          lifespan: { min: 440, max: 880 },
          emitting: false,
        })
        .setDepth(54);

      this.initFishingActors();
      this.initSpaceActors();

      this.isCreated = true;
      this.syncFromSnapshot(latestSnapshot, true);
      this.stepSimulation(0, 16.6);

      if (!disposed) {
        onReady();
      }
    }

    private initFishingActors(): void {
      // Multi-depth ambient fish schools (near-surface silver shoal + mid-depth reef shoal)
      const specs: Array<{
        band: "surface" | "deep";
        rx: number;
        ry: number;
        speed: number;
        dir: 1 | -1;
        scale: number;
      }> = [
        { band: "surface", rx: 0.18, ry: 0.255, speed: 24, dir: 1, scale: 0.86 },
        { band: "surface", rx: 0.23, ry: 0.28, speed: 24, dir: 1, scale: 0.72 },
        { band: "surface", rx: 0.15, ry: 0.29, speed: 24, dir: 1, scale: 0.65 },
        { band: "surface", rx: 0.76, ry: 0.265, speed: 21, dir: -1, scale: 0.82 },
        { band: "surface", rx: 0.81, ry: 0.29, speed: 21, dir: -1, scale: 0.68 },
        { band: "deep", rx: 0.31, ry: 0.48, speed: 15, dir: 1, scale: 0.78 },
        { band: "deep", rx: 0.35, ry: 0.51, speed: 15, dir: 1, scale: 0.62 },
        { band: "deep", rx: 0.68, ry: 0.61, speed: 17, dir: -1, scale: 0.76 },
        { band: "deep", rx: 0.64, ry: 0.64, speed: 17, dir: -1, scale: 0.6 },
      ];

      this.minnows = specs.map((s, idx) => {
        const tex = s.band === "surface" ? "adv-minnow-0" : "adv-minnow-1";
        const sprite = this.add
          .image(0, 0, tex)
          .setDepth(s.band === "surface" ? 14 : 11)
          .setAlpha(s.band === "surface" ? 0.52 : 0.32);
        return {
          sprite,
          band: s.band,
          baseX: s.rx * this.snap.stageSize.w,
          baseYRatio: s.ry,
          speed: s.speed,
          dir: s.dir,
          phase: idx * 1.15,
          scale: s.scale,
          scareVx: 0,
          scareVy: 0,
        };
      });

      this.boatContainer = this.add.container(0, 0).setDepth(39);
      this.boatSprite = this.add
        .image(0, 0, "adv-otter-boat-normal")
        .setOrigin(0.5, 44 / 66)
        .setScale(1 / this.dpr);
      this.boatOverlayGraphics = this.add.graphics();
      this.boatContainer.add([this.boatSprite, this.boatOverlayGraphics]);

      this.waveFrontGraphics = this.add.graphics().setDepth(41);
      this.lineGraphics = this.add.graphics().setDepth(42);
      this.bobberSprite = this.add
        .image(0, 0, "adv-bobber")
        .setDepth(43)
        .setScale(1 / this.dpr);
      this.hookGraphics = this.add.graphics().setDepth(44);
    }

    private initSpaceActors(): void {
      this.spaceOverlayGraphics = this.add.graphics().setDepth(26);

      this.rocketContainer = this.add.container(0, 0).setDepth(45);
      this.rocketFlameGraphics = this.add.graphics();
      this.rocketSprite = this.add
        .image(0, 0, "adv-rocket-normal")
        .setOrigin(0.5, 0.56)
        .setScale(1 / this.dpr);
      this.rocketFxGraphics = this.add.graphics();
      this.rocketContainer.add([
        this.rocketFlameGraphics,
        this.rocketSprite,
        this.rocketFxGraphics,
      ]);
    }

    public applyCameraViewport(w: number, h: number): void {
      const nextDpr = getDpr();
      if (nextDpr !== this.dpr) {
        this.dpr = nextDpr;
        ensureAdventureTextures(this, this.dpr);
        this.rescaleDprSprites();
      }
      const pw = Math.max(2, Math.round(w * this.dpr));
      const ph = Math.max(2, Math.round(h * this.dpr));
      if (
        this.scale.width !== pw ||
        this.scale.height !== ph
      ) {
        this.scale.resize(pw, ph);
      }
      const cam = this.cameras.main;
      cam.setViewport(0, 0, pw, ph);
      cam.setZoom(this.dpr);
      cam.centerOn(w * 0.5, h * 0.5);
    }

    private rescaleDprSprites(): void {
      if (this.boatSprite) this.boatSprite.setScale(1 / this.dpr);
      if (this.bobberSprite) this.bobberSprite.setScale(1 / this.dpr);
      if (this.rocketSprite) this.rocketSprite.setScale(1 / this.dpr);
    }

    public syncFromSnapshot(
      next: AdventureSceneSnapshot,
      forceReset = false,
    ): void {
      const prev = this.snap;
      this.snap = next;
      if (!this.isCreated) return;

      if (
        forceReset ||
        prev.stageSize.w !== next.stageSize.w ||
        prev.stageSize.h !== next.stageSize.h
      ) {
        this.applyCameraViewport(next.stageSize.w, next.stageSize.h);
      }

      const modeChanged = forceReset || this.prevMode !== next.mode;
      const questionChanged =
        forceReset || this.prevQuestionKey !== next.questionKey;

      if (modeChanged) {
        const isFish = next.mode === "fishing";
        this.fishingRoot.setVisible(isFish);
        this.boatContainer.setVisible(isFish);
        this.waveFrontGraphics.setVisible(isFish);
        this.lineGraphics.setVisible(isFish);
        this.bobberSprite.setVisible(isFish);
        this.hookGraphics.setVisible(isFish);
        for (const m of this.minnows) m.sprite.setVisible(isFish);

        this.ambientBubbleEmitter.killAll();
        this.burstBubbleEmitter.killAll();
        this.splashDropletEmitter.killAll();
        this.ambientBubbleEmitter.setVisible(isFish);
        this.burstBubbleEmitter.setVisible(isFish);
        this.splashDropletEmitter.setVisible(isFish);

        this.spaceRoot.setVisible(!isFish);
        this.spaceOverlayGraphics.setVisible(!isFish);
        this.rocketContainer.setVisible(!isFish);

        this.rocketSmokeEmitter.killAll();
        this.rocketFlameEmitter.killAll();
        this.stardustEmitter.killAll();
        this.celebrationStarEmitter.killAll();
        this.rocketSmokeEmitter.setVisible(!isFish);
        this.rocketFlameEmitter.setVisible(!isFish);
        this.stardustEmitter.setVisible(!isFish);

        this.ripples = [];
        this.hookReady = false;
        this.rocketReady = false;
      }

      if (next.mode === "fishing") {
        this.ensureFishPool(next.entities.length);
        if (questionChanged) {
          this.hookReady = false;
          for (const node of this.fishNodes) {
            node.initialized = false;
            node.leapT = 0;
            node.wrongShakeT = 0;
          }
        }
        // Trigger one-shot water splash / bubbles on feedback or aim transitions
        if (
          !next.reducedMotion &&
          next.aimedIndex !== null &&
          next.aimedIndex !== this.prevAimedIndex &&
          next.feedbackState === "none"
        ) {
          const waterY = getWaterLineY(next.stageSize.h);
          const spot = next.entities[next.aimedIndex]?.spot;
          if (spot) {
            const bx = (spot.x / 100) * next.stageSize.w;
            this.spawnRipple(
              next.stageSize.w * 0.5 * 0.62 + bx * 0.38,
              waterY,
              22,
            );
          }
        }
        if (
          (next.phase === "acting" || next.phase === "awaiting") &&
          this.prevPhase === "idle" &&
          next.effectiveTargetIndex !== null
        ) {
          const spot = next.entities[next.effectiveTargetIndex]?.spot;
          if (spot) {
            const waterY = getWaterLineY(next.stageSize.h);
            const bx =
              next.stageSize.w * 0.5 * 0.66 +
              ((spot.x / 100) * next.stageSize.w) * 0.34;
            this.spawnRipple(bx, waterY + 2, 30);
            if (!next.reducedMotion) {
              this.splashDropletEmitter.explode(6, bx, waterY + 2);
            }
          }
        }
        if (
          next.feedbackState === "correct" &&
          this.prevFeedbackState !== "correct"
        ) {
          const rightEntity = next.entities.find((e) => e.state === "right");
          if (rightEntity) {
            const node = this.fishNodes[rightEntity.index];
            if (node) node.leapT = 0.001;
          }
          const cx = (CAUGHT_FISH_PCT.x / 100) * next.stageSize.w;
          const waterY = getWaterLineY(next.stageSize.h);
          this.spawnRipple(cx, waterY + 2, 46);
          if (!next.reducedMotion) {
            this.splashDropletEmitter.explode(18, cx, waterY + 4);
            this.celebrationStarEmitter.explode(
              14,
              cx,
              (CAUGHT_FISH_PCT.y / 100) * next.stageSize.h - 10,
            );
            this.scareMinnowsNear(cx, waterY + 28, 130);
          }
        } else if (
          next.feedbackState === "wrong" &&
          this.prevFeedbackState !== "wrong"
        ) {
          const wrongEntity = next.entities.find((e) => e.state === "wrong");
          if (wrongEntity) {
            const node = this.fishNodes[wrongEntity.index];
            if (node) node.wrongShakeT = 0.52;
            if (!next.reducedMotion) {
              const wx = (wrongEntity.spot.x / 100) * next.stageSize.w;
              const wy = (wrongEntity.spot.y / 100) * next.stageSize.h - 12;
              this.burstBubbleEmitter.explode(14, wx, wy);
            }
          }
        }
      } else {
        this.ensurePlanetPool(next.entities.length);
        if (questionChanged || (next.feedbackState === "none" && this.prevFeedbackState !== "none")) {
          this.flightProgress = 0;
        }
        // Trigger launchpad takeoff smoke on liftoff
        if (
          (next.phase === "acting" || next.phase === "awaiting") &&
          this.prevPhase === "idle"
        ) {
          this.flightProgress = next.reducedMotion ? 1 : 0.04;
          if (!next.reducedMotion) {
            const padX = (PAD_POS.x / 100) * next.stageSize.w;
            const padY = (PAD_POS.y / 100) * next.stageSize.h;
            this.rocketSmokeEmitter.explode(14, padX, padY + 10);
          }
        }
        if (
          (next.phase === "acting" || next.phase === "awaiting") &&
          this.prevPhase === "idle" &&
          next.effectiveTargetIndex !== null
        ) {
          const spot = next.entities[next.effectiveTargetIndex]?.spot;
          if (spot) {
            const waterY = getWaterLineY(next.stageSize.h);
            const bx =
              next.stageSize.w * 0.5 * 0.66 +
              ((spot.x / 100) * next.stageSize.w) * 0.34;
            this.spawnRipple(bx, waterY + 2, 30);
            if (!next.reducedMotion) {
              this.splashDropletEmitter.explode(6, bx, waterY + 2);
            }
          }
        }
        if (
          next.feedbackState === "correct" &&
          this.prevFeedbackState !== "correct"
        ) {
          const rightEntity = next.entities.find((e) => e.state === "right");
          if (rightEntity) {
            const pNode = this.planetNodes[rightEntity.index];
            if (pNode) {
              pNode.shockwaveT = 0.001;
              pNode.flagPopT = 0.001;
            }
            if (!next.reducedMotion) {
              const px = (rightEntity.spot.x / 100) * next.stageSize.w;
              const py = (rightEntity.spot.y / 100) * next.stageSize.h - 12;
              this.stardustEmitter.explode(18, px, py);
              this.celebrationStarEmitter.explode(12, px, py - 8);
            }
          }
        } else if (
          next.feedbackState === "wrong" &&
          this.prevFeedbackState !== "wrong"
        ) {
          const wrongEntity = next.entities.find((e) => e.state === "wrong");
          if (wrongEntity) {
            const pNode = this.planetNodes[wrongEntity.index];
            if (pNode) {
              pNode.wrongPulseT = 0.56;
            }
            if (!next.reducedMotion) {
              const px = (wrongEntity.spot.x / 100) * next.stageSize.w;
              const py = (wrongEntity.spot.y / 100) * next.stageSize.h - 6;
              this.rocketFlameEmitter.explode(12, px, py);
            }
          }
        }
      }

      this.prevMode = next.mode;
      this.prevQuestionKey = next.questionKey;
      this.prevFeedbackState = next.feedbackState;
      this.prevPhase = next.phase;
      this.prevAimedIndex = next.aimedIndex;
    }

    private ensureFishPool(count: number): void {
      while (this.fishNodes.length < count) {
        const idx = this.fishNodes.length;
        const variant = idx % FISH_PALETTES.length;
        const container = this.add.container(0, 0);
        const halo = this.add.graphics();
        const tail = this.add
          .image(-32, 0, `adv-fish-tail-${variant}`)
          .setOrigin(30 / 34, 0.5);
        const body = this.add
          .image(0, 0, `adv-fish-body-${variant}-normal`)
          .setOrigin(0.5, 0.5);
        container.add([halo, tail, body]);
        this.fishingRoot.add(container);
        this.fishNodes.push({
          container,
          halo,
          tail,
          body,
          variant,
          expr: "normal",
          flipped: false,
          curX: 0,
          curY: 0,
          initialized: false,
          leapT: 0,
          wrongShakeT: 0,
        });
      }
      for (let i = 0; i < this.fishNodes.length; i++) {
        this.fishNodes[i].container.setVisible(
          this.snap.mode === "fishing" && i < count,
        );
      }
    }

    private ensurePlanetPool(count: number): void {
      while (this.planetNodes.length < count) {
        const idx = this.planetNodes.length;
        const variant = idx % PLANET_WORLDS.length;
        const world = PLANET_WORLDS[variant];
        const container = this.add.container(0, 0);
        const backFx = this.add.graphics();
        const children: PhaserTypes.GameObjects.GameObject[] = [backFx];

        let ringBack: PhaserTypes.GameObjects.Image | undefined;
        let moonBack: PhaserTypes.GameObjects.Image | undefined;
        if (world.hasRing) {
          ringBack = this.add
            .image(0, 0, `adv-planet-ring-back-${variant}`)
            .setOrigin(0.5, 0.5);
          children.push(ringBack);
        } else {
          moonBack = this.add
            .image(0, 0, `adv-planet-moon-${variant}`)
            .setOrigin(0.5, 0.5);
          children.push(moonBack);
        }

        const core = this.add
          .image(0, 0, `adv-planet-core-${variant}`)
          .setOrigin(0.5, 0.5);
        children.push(core);

        let moonFront: PhaserTypes.GameObjects.Image | undefined;
        let ringFront: PhaserTypes.GameObjects.Image | undefined;
        if (world.hasRing) {
          ringFront = this.add
            .image(0, 0, `adv-planet-ring-front-${variant}`)
            .setOrigin(0.5, 0.5);
          children.push(ringFront);
        } else {
          moonFront = this.add
            .image(0, 0, `adv-planet-moon-${variant}`)
            .setOrigin(0.5, 0.5);
          children.push(moonFront);
        }

        const flag = this.add
          .image(11, -21, "adv-sprout-flag")
          .setOrigin(8 / 34, 30 / 34)
          .setVisible(false);
        const frontFx = this.add.graphics();
        children.push(flag, frontFx);

        container.add(children);
        this.spaceRoot.add(container);
        this.planetNodes.push({
          container,
          backFx,
          ringBack,
          moonBack,
          core,
          moonFront,
          ringFront,
          flag,
          frontFx,
          variant,
          hasRing: world.hasRing,
          shockwaveT: 0,
          wrongPulseT: 0,
          flagPopT: 0,
        });
      }
      for (let i = 0; i < this.planetNodes.length; i++) {
        this.planetNodes[i].container.setVisible(
          this.snap.mode === "space_launch" && i < count,
        );
      }
    }

    private spawnRipple(x: number, y: number, maxRadius = 26): void {
      if (this.ripples.length > 8) this.ripples.shift();
      this.ripples.push({
        x,
        y,
        age: 0,
        maxAge: 0.72,
        maxRadius,
      });
    }

    private scareMinnowsNear(x: number, y: number, radius: number): void {
      for (const m of this.minnows) {
        const dx = m.sprite.x - x;
        const dy = m.sprite.y - y;
        const dist = Math.hypot(dx, dy);
        if (dist < radius && dist > 1) {
          const strength = (1 - dist / radius) * 115;
          m.scareVx += (dx / dist) * strength;
          m.scareVy += (dy / dist) * strength * 0.45;
        }
      }
    }

    private sampleWaveY(x: number, tSec: number, waterBaseY: number): number {
      if (this.snap.reducedMotion) return waterBaseY;
      return (
        waterBaseY +
        Math.sin(x * 0.022 + tSec * 2.15) * 3.1 +
        Math.cos(x * 0.039 - tSec * 1.55) * 1.6
      );
    }

    update(time: number, delta: number): void {
      if (!this.isCreated) return;
      if (latestSnapshot !== this.snap) {
        this.syncFromSnapshot(latestSnapshot, false);
      }
      const clampedDelta = Math.min(50, Math.max(4, delta));
      this.stepSimulation(time * 0.001, clampedDelta);
    }

    private stepSimulation(tSec: number, dtMs: number): void {
      const dt = dtMs * 0.001;
      if (this.snap.mode === "fishing") {
        this.stepFishing(tSec, dt);
      } else {
        this.stepSpace(tSec, dt);
      }
    }

    /* ================= DEEP SEA FISHING SCENE UPDATE ================= */

    private stepFishing(tSec: number, dt: number): void {
      const { stageSize, reducedMotion, entities, phase, feedbackState } =
        this.snap;
      const sw = stageSize.w;
      const sh = stageSize.h;
      const waterY = getWaterLineY(sh);
      const animT = reducedMotion ? 0 : tSec;

      // Ambient rising seabed bubbles
      if (!reducedMotion) {
        this.bubbleEmitCarry += dt * 3.2;
        while (this.bubbleEmitCarry >= 1) {
          this.bubbleEmitCarry -= 1;
          const bx = 28 + Math.random() * Math.max(80, sw - 56);
          this.ambientBubbleEmitter.emitParticleAt(bx, sh - 18, 1);
        }
      }

      this.drawFishingEnvironment(sw, sh, waterY, animT);
      this.stepMinnows(sw, sh, waterY, animT, dt);

      // Boat & Otter Captain riding the live surface wave
      const boatBase = getBoatAnchor(stageSize);
      const waveAtBoat = this.sampleWaveY(boatBase.x, animT, waterY);
      const waveSlope = reducedMotion
        ? 0
        : (this.sampleWaveY(boatBase.x + 18, animT, waterY) -
            this.sampleWaveY(boatBase.x - 18, animT, waterY)) /
          36;
      const boatX = boatBase.x;
      const boatY = waveAtBoat - 2;
      const boatAngleRad = Math.atan(waveSlope) * 0.65;

      const isReeling = phase === "acting" || phase === "awaiting";
      const isCaught = feedbackState === "correct";
      const isWrong = feedbackState === "wrong";
      const otterExpr: OtterExpr = isCaught
        ? "caught"
        : isWrong
          ? "wrong"
          : "normal";
      this.boatSprite.setTexture(`adv-otter-boat-${otterExpr}`);
      this.boatContainer.setPosition(boatX, boatY);
      this.boatContainer.setRotation(boatAngleRad);

      // Draw keep-net progress buoys + bending bamboo fishing rod on boatOverlayGraphics
      const bg = this.boatOverlayGraphics;
      bg.clear();
      const total = Math.max(1, this.snap.totalCount);
      const buoyStart = -Math.min(36, (total - 1) * 5.2);
      for (let i = 0; i < total; i++) {
        const bx = buoyStart + i * 10.4;
        const lit = i < this.snap.matchedCount;
        if (lit) {
          bg.fillStyle(0xfde047, 0.35);
          bg.fillCircle(bx, 13.5, 5.4);
        }
        bg.fillStyle(lit ? 0xfde047 : 0xffffff, lit ? 1 : 0.38);
        bg.fillCircle(bx, 13.5, 3.3);
        bg.lineStyle(1, 0x0c4a6e, 0.9);
        bg.strokeCircle(bx, 13.5, 3.3);
      }

      // Dynamic bamboo rod bend based on hook tension
      const hasAim = this.snap.aimedIndex !== null && feedbackState === "none";
      const rodLocalEndX = isReeling ? 43 : isCaught ? 41 : hasAim ? 46 : 48;
      const rodLocalEndY = isReeling
        ? -1
        : isCaught
          ? -13
          : hasAim
            ? -5
            : -9.5;
      const rodCtrlX = 28;
      const rodCtrlY = isReeling ? -20 : isCaught ? -25 : -21;

      bg.lineStyle(3.3, 0xeab308, 1);
      bg.beginPath();
      for (let s = 0; s <= 12; s++) {
        const u = s / 12;
        const mu = 1 - u;
        const rx = mu * mu * 8 + 2 * mu * u * rodCtrlX + u * u * rodLocalEndX;
        const ry = mu * mu * -8 + 2 * mu * u * rodCtrlY + u * u * rodLocalEndY;
        if (s === 0) bg.moveTo(rx, ry);
        else bg.lineTo(rx, ry);
      }
      bg.strokePath();
      bg.fillStyle(0xfef08a, 1);
      bg.fillCircle(rodLocalEndX, rodLocalEndY, 1.8);

      const cosB = Math.cos(boatAngleRad);
      const sinB = Math.sin(boatAngleRad);
      const rodTipX = boatX + rodLocalEndX * cosB - rodLocalEndY * sinB;
      const rodTipY = boatY + rodLocalEndX * sinB + rodLocalEndY * cosB;

      // Target hook coordinates
      const targetHookPct = (() => {
        if (isCaught) return { x: CAUGHT_FISH_PCT.x, y: CAUGHT_FISH_PCT.y - 9 };
        if (
          (isReeling || isWrong) &&
          this.snap.effectiveTargetIndex !== null &&
          entities[this.snap.effectiveTargetIndex]
        ) {
          const bite = bitePointForFish(
            entities[this.snap.effectiveTargetIndex].spot,
            stageSize,
          );
          return isReeling
            ? { x: bite.x, y: Math.max(25, bite.y - 7) }
            : { x: bite.x, y: Math.max(25, bite.y - 3) };
        }
        return this.snap.hookPct ?? HOOK_HOME;
      })();

      const goalHookX = (targetHookPct.x / 100) * sw;
      const goalHookY = (targetHookPct.y / 100) * sh;

      if (!this.hookReady || reducedMotion) {
        this.hookWorldX = goalHookX;
        this.hookWorldY = goalHookY;
        this.hookVelX = 0;
        this.hookVelY = 0;
        this.hookReady = true;
      } else {
        const prevX = this.hookWorldX;
        const prevY = this.hookWorldY;
        const stiffness = isReeling || isCaught ? 26 : 20;
        const alpha = 1 - Math.exp(-stiffness * dt);
        this.hookWorldX += (goalHookX - this.hookWorldX) * alpha;
        this.hookWorldY += (goalHookY - this.hookWorldY) * alpha;
        this.hookVelX = (this.hookWorldX - prevX) / Math.max(0.004, dt);
        this.hookVelY = (this.hookWorldY - prevY) / Math.max(0.004, dt);

        const moveSpeed = Math.hypot(this.hookVelX, this.hookVelY);
        if (moveSpeed > 95 && this.hookWorldY > waterY + 10) {
          if (Math.random() < Math.min(0.65, moveSpeed * 0.0018)) {
            this.burstBubbleEmitter.emitParticleAt(
              this.hookWorldX + (Math.random() - 0.5) * 8,
              this.hookWorldY - 4,
              1,
            );
          }
          this.scareMinnowsNear(this.hookWorldX, this.hookWorldY, 64);
        }
        // Surface crossing splash & ripple
        if (
          (prevY < waterY + 8 && this.hookWorldY >= waterY + 8) ||
          (prevY >= waterY + 8 && this.hookWorldY < waterY + 8)
        ) {
          this.spawnRipple(this.hookWorldX, waterY + 2, 24);
          this.splashDropletEmitter.explode(5, this.hookWorldX, waterY + 2);
        }
      }

      // Interactive option fish containers
      const metrics = getEntityArtMetrics("fishing", stageSize);
      const baseScale = metrics.artW / 124 / this.dpr;

      for (let i = 0; i < entities.length; i++) {
        const item = entities[i];
        const node = this.fishNodes[i];
        if (!node) continue;

        const isBeingReeled =
          isReeling &&
          this.snap.effectiveTargetIndex === i &&
          feedbackState === "none";
        const targetSpot =
          item.state === "right" ? CAUGHT_FISH_PCT : item.spot;
        const targetX =
          (targetSpot.x / 100) * sw +
          (isBeingReeled ? (sw * 0.5 - (targetSpot.x / 100) * sw) * 0.14 : 0);
        const targetY =
          (targetSpot.y / 100) * sh +
          metrics.artCenterOffsetY -
          (isBeingReeled ? 16 : 0);

        if (!node.initialized || reducedMotion) {
          node.curX = targetX;
          node.curY = targetY;
          node.initialized = true;
        } else if (item.state === "right") {
          node.leapT = Math.min(1, node.leapT + dt * 2.85);
          const ease = 1 - Math.pow(1 - node.leapT, 3);
          const arcLift = Math.sin(node.leapT * Math.PI) * 26;
          node.curX += (targetX - node.curX) * Math.min(1, dt * 11);
          node.curY =
            node.curY +
            (targetY - node.curY) * Math.min(1, ease * 0.42 + dt * 9) -
            arcLift * dt * 4.5;
        } else {
          const k = 1 - Math.exp(-12 * dt);
          node.curX += (targetX - node.curX) * k;
          node.curY += (targetY - node.curY) * k;
        }

        // Gentle idle swim offset & wrong escape shake
        let swimX = 0;
        let swimY = 0;
        let pitchRad = 0;
        if (!reducedMotion) {
          if (item.state === "idle" || item.state === "dimmed" || item.state === "solution") {
            const freq = 1.65 + (i % 3) * 0.24;
            swimX = Math.sin(animT * freq + i * 1.7) * 3.6;
            swimY = Math.cos(animT * (freq * 0.85) + i * 2.1) * 2.4;
          } else if (item.state === "aimed") {
            // Lean eagerly toward the golden star-bait
            const dx = this.hookWorldX - node.curX;
            const dy = this.hookWorldY - node.curY;
            pitchRad =
              Math.max(-0.18, Math.min(0.18, (dy / Math.max(48, Math.abs(dx))) * 0.22)) *
              item.spot.dir;
            swimY = Math.sin(animT * 5.2) * 1.4;
          }
          if (node.wrongShakeT > 0) {
            node.wrongShakeT = Math.max(0, node.wrongShakeT - dt);
            const decay = node.wrongShakeT / 0.52;
            swimX += Math.sin(node.wrongShakeT * 46) * 10 * decay;
            pitchRad += Math.cos(node.wrongShakeT * 42) * 0.16 * decay;
          }
        }

        const expr: FishExpr =
          item.state === "right"
            ? "correct"
            : item.state === "wrong"
              ? "wrong"
              : item.state === "aimed"
                ? "aimed"
                : "normal";
        if (node.expr !== expr) {
          node.expr = expr;
          node.body.setTexture(`adv-fish-body-${node.variant}-${expr}`);
        }

        const flipped = item.spot.dir === -1;
        node.flipped = flipped;
        const stateScale =
          item.state === "right"
            ? 1.08
            : item.state === "aimed"
              ? 1.06
              : item.state === "solution"
                ? 1.04
                : 1;

        node.container.setPosition(node.curX + swimX, node.curY + swimY);
        node.container.setRotation(pitchRad);
        node.container.setAlpha(item.state === "dimmed" ? 0.46 : 1);
        node.container.setDepth(
          item.state === "right" || item.state === "solution"
            ? 38
            : item.state === "aimed"
              ? 35
              : 30,
        );

        const sx = (flipped ? -1 : 1) * baseScale * stateScale;
        const sy = baseScale * stateScale;
        node.body.setScale(sx, sy);

        // Wagging tail animation attached to peduncle (x=-34 in 124-wide local space)
        const wagFreq =
          item.state === "aimed" || item.state === "right" ? 11.5 : 4.8;
        const wagAmp =
          item.state === "aimed" || item.state === "right" ? 0.24 : 0.13;
        const wagAngle = reducedMotion
          ? 0
          : Math.sin(animT * wagFreq + i * 1.3) * wagAmp;
        const peduncleOffset = (flipped ? 1 : -1) * 32 * baseScale * stateScale;
        node.tail.setPosition(peduncleOffset, 0);
        node.tail.setScale(
          sx * (reducedMotion ? 1 : 0.94 + Math.cos(animT * wagFreq + i) * 0.08),
          sy,
        );
        node.tail.setRotation(flipped ? -wagAngle : wagAngle);

        // Halo / sonar / solution pearl ring
        this.drawFishHalo(
          node.halo,
          item.state,
          metrics.artW * stateScale,
          metrics.artH * stateScale,
          animT,
        );
      }

      // Foreground ocean wave layer & surface ripples
      this.drawFrontWavesAndRipples(sw, waterY, animT, dt);

      // Parabolic / catenary fishing line, floating bobber & gleaming J-hook
      this.drawParabolicFishingLineAndHook(
        rodTipX,
        rodTipY,
        waterY,
        animT,
        isReeling,
        isCaught,
        isWrong,
        hasAim,
      );
    }

    private drawFishingEnvironment(
      sw: number,
      sh: number,
      waterY: number,
      t: number,
    ): void {
      const g = this.bgGraphics;
      g.clear();

      // Sky & glowing sun
      const sunX = sw * 0.84;
      const sunY = Math.max(22, waterY * 0.45);
      g.fillStyle(0xfef08a, 0.28);
      g.fillCircle(sunX, sunY, 27);
      g.fillStyle(0xfde047, 0.94);
      g.fillCircle(sunX, sunY, 17.5);

      // Soft drifting clouds
      const cloudDrift = Math.sin(t * 0.22) * 8;
      g.fillStyle(0xffffff, 0.86);
      const c1x = sw * 0.14 + cloudDrift;
      const c1y = Math.max(15, waterY * 0.36);
      g.fillRoundedRect(c1x, c1y, 58, 12, 6);
      g.fillCircle(c1x + 17, c1y, 10);
      g.fillCircle(c1x + 36, c1y - 2, 11.5);

      g.fillStyle(0xffffff, 0.68);
      const c2x = sw * 0.66 - cloudDrift * 0.7;
      const c2y = Math.max(12, waterY * 0.28);
      g.fillRoundedRect(c2x, c2y, 46, 10, 5);
      g.fillCircle(c2x + 15, c2y, 8);
      g.fillCircle(c2x + 29, c2y - 1, 9);

      // Back rolling ocean surface wave
      g.fillStyle(0x62cef0, 0.72);
      g.beginPath();
      g.moveTo(0, waterY + 14);
      for (let x = 0; x <= sw + 16; x += 16) {
        const wy =
          waterY -
          4 +
          Math.sin(x * 0.02 - t * 1.65) * 3.4 +
          Math.cos(x * 0.035 + t * 1.1) * 1.5;
        g.lineTo(x, wy);
      }
      g.lineTo(sw, waterY + 18);
      g.closePath();
      g.fillPath();

      // Pulsing underwater sunbeams (god-rays)
      const rays = [
        { x0: 0.19, w0: 0.095, skew: 0.11, phase: 0 },
        { x0: 0.45, w0: 0.11, skew: 0.13, phase: 2.1 },
        { x0: 0.72, w0: 0.085, skew: 0.1, phase: 4.0 },
      ];
      for (const ray of rays) {
        const pulse = 0.08 + (Math.sin(t * 1.1 + ray.phase) * 0.5 + 0.5) * 0.08;
        g.fillStyle(0xe0f7ff, pulse);
        g.beginPath();
        g.moveTo(sw * ray.x0, waterY + 2);
        g.lineTo(sw * (ray.x0 + ray.w0), waterY + 2);
        g.lineTo(sw * (ray.x0 + ray.w0 + ray.skew), sh - 22);
        g.lineTo(sw * (ray.x0 + ray.skew * 0.42), sh - 22);
        g.closePath();
        g.fillPath();
      }

      // Far parallax silhouette reef
      g.fillStyle(0x093f66, 0.46);
      g.beginPath();
      g.moveTo(0, sh);
      for (let x = 0; x <= sw + 20; x += 20) {
        const ry =
          sh -
          48 +
          Math.sin(x * 0.014 + 0.6) * 11 +
          Math.cos(x * 0.029) * 5;
        g.lineTo(x, ry);
      }
      g.lineTo(sw, sh);
      g.closePath();
      g.fillPath();

      // Seabed sandy ridges
      g.fillStyle(0x1f718d, 0.96);
      g.beginPath();
      g.moveTo(0, sh);
      for (let x = 0; x <= sw + 20; x += 20) {
        const sy = sh - 28 + Math.sin(x * 0.016 + 1.5) * 6.5;
        g.lineTo(x, sy);
      }
      g.lineTo(sw, sh);
      g.closePath();
      g.fillPath();

      g.fillStyle(0x0d3b56, 0.58);
      g.beginPath();
      g.moveTo(0, sh);
      for (let x = 0; x <= sw + 20; x += 20) {
        const sy = sh - 15 + Math.cos(x * 0.019) * 4.5;
        g.lineTo(x, sy);
      }
      g.lineTo(sw, sh);
      g.closePath();
      g.fillPath();

      // Swaying left & right kelp blades + branching pink & purple corals
      const sway1 = Math.sin(t * 1.45) * 7;
      const sway2 = Math.sin(t * 1.2 - 1.4) * 6.5;
      this.drawKelpBlade(g, 28, sh - 4, 86, sway1, 0x10b981, 0.84);
      this.drawKelpBlade(g, 48, sh - 3, 66, sway1 * 0.8, 0x34d399, 0.78);
      this.drawKelpBlade(g, sw - 28, sh - 4, 90, sway2, 0x10b981, 0.84);
      this.drawKelpBlade(g, sw - 48, sh - 3, 64, sway2 * 0.8, 0x2dd4bf, 0.76);

      // Left pink coral & right purple coral
      this.drawCoralBranch(g, Math.min(82, sw * 0.12), sh - 9, 0xfb7185);
      this.drawCoralBranch(g, Math.max(sw - 84, sw * 0.86), sh - 9, 0xa78bfa);

      // Cute starfish on left seabed
      const sfx = Math.min(138, sw * 0.21);
      const sfy = sh - 14;
      g.fillStyle(0xfb923c, 0.95);
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 10.5 : 4.8;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const px = sfx + Math.cos(a) * r;
        const py = sfy + Math.sin(a) * r * 0.86;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fillPath();
      g.fillStyle(0x431407, 1);
      g.fillCircle(sfx - 2, sfy - 0.5, 1.1);
      g.fillCircle(sfx + 2, sfy - 0.5, 1.1);

      // Pearl clam gently breathing on right seabed
      const clx = Math.max(sw - 142, sw * 0.77);
      const cly = sh - 14;
      const openLift = 3.5 + (Math.sin(t * 1.6) * 0.5 + 0.5) * 3;
      g.fillStyle(0xf472b6, 0.94);
      g.fillEllipse(clx, cly + 2, 26, 11);
      g.fillStyle(0xfbcfe8, 0.92);
      g.fillEllipse(clx, cly - openLift, 24, 9);
      g.fillStyle(0xfffbeb, 1);
      g.fillCircle(clx, cly - 1, 3.8);
    }

    private drawKelpBlade(
      g: PhaserTypes.GameObjects.Graphics,
      baseX: number,
      baseY: number,
      height: number,
      tipSway: number,
      color: number,
      alpha: number,
    ): void {
      g.fillStyle(color, alpha);
      g.beginPath();
      g.moveTo(baseX - 4.5, baseY);
      const steps = 8;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const wave = Math.sin(u * Math.PI * 1.6) * 6 + tipSway * u * u;
        const halfW = (1 - u * 0.82) * 5;
        g.lineTo(baseX + wave - halfW, baseY - height * u);
      }
      for (let i = steps; i >= 1; i--) {
        const u = i / steps;
        const wave = Math.sin(u * Math.PI * 1.6) * 6 + tipSway * u * u;
        const halfW = (1 - u * 0.82) * 5;
        g.lineTo(baseX + wave + halfW, baseY - height * u);
      }
      g.lineTo(baseX + 4.5, baseY);
      g.closePath();
      g.fillPath();
    }

    private drawCoralBranch(
      g: PhaserTypes.GameObjects.Graphics,
      x: number,
      y: number,
      color: number,
    ): void {
      g.lineStyle(6.5, color, 0.88);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y - 26);
      g.moveTo(x, y - 12);
      g.lineTo(x - 11, y - 22);
      g.moveTo(x, y - 14);
      g.lineTo(x + 11, y - 23);
      g.strokePath();
      g.fillStyle(color, 0.9);
      g.fillCircle(x, y - 26, 3.4);
      g.fillCircle(x - 11, y - 22, 3.2);
      g.fillCircle(x + 11, y - 23, 3.2);
    }

    private stepMinnows(
      sw: number,
      sh: number,
      waterY: number,
      t: number,
      dt: number,
    ): void {
      for (const m of this.minnows) {
        if (!this.snap.reducedMotion) {
          m.baseX += m.dir * m.speed * dt + m.scareVx * dt;
          m.scareVx *= Math.exp(-4.5 * dt);
          m.scareVy *= Math.exp(-4.5 * dt);

          if (m.dir === 1 && m.baseX > sw + 32) m.baseX = -32;
          if (m.dir === -1 && m.baseX < -32) m.baseX = sw + 32;
        }
        const minY = waterY + (m.band === "surface" ? 13 : 36);
        const rawY =
          m.baseYRatio * sh +
          (this.snap.reducedMotion
            ? 0
            : Math.sin(t * 2.4 + m.phase) * 3.5 + m.scareVy * 0.25);
        const y = Math.max(minY, Math.min(sh - 34, rawY));
        m.sprite.setPosition(m.baseX, y);
        const flip = m.scareVx !== 0 && Math.abs(m.scareVx) > 28
          ? Math.sign(m.scareVx)
          : m.dir;
        m.sprite.setScale((flip >= 0 ? 1 : -1) * (m.scale / this.dpr), m.scale / this.dpr);
      }
    }

    private drawFishHalo(
      g: PhaserTypes.GameObjects.Graphics,
      state: EntityVisualState,
      artW: number,
      artH: number,
      t: number,
    ): void {
      g.clear();
      if (state === "solution") {
        const pulse = 1 + Math.sin(t * 4.5) * 0.05;
        const r = Math.max(artW, artH) * 0.47 * pulse;
        g.fillStyle(0xfacc15, 0.17);
        g.fillEllipse(2, 0, artW * 0.94 * pulse, artH * 0.88 * pulse);
        g.lineStyle(2.5, 0xfde047, 0.96);
        drawDashedCircle(g, 2, 0, r * 0.84, 14, 0.58, t * 0.9);
      } else if (state === "aimed") {
        const pulse = 1 + Math.sin(t * 5.2) * 0.035;
        g.fillStyle(0x38bdf8, 0.14);
        g.fillEllipse(2, 0, artW * 0.9 * pulse, artH * 0.84 * pulse);
        g.lineStyle(2.1, 0xfde047, 0.92);
        drawDashedCircle(
          g,
          2,
          0,
          Math.max(artW, artH) * 0.39 * pulse,
          12,
          0.55,
          -t * 1.1,
        );
      }
    }

    private drawFrontWavesAndRipples(
      sw: number,
      waterY: number,
      t: number,
      dt: number,
    ): void {
      const g = this.waveFrontGraphics;
      g.clear();

      // Translucent crest ribbon over water surface
      g.fillStyle(0x26a9d8, 0.56);
      g.beginPath();
      g.moveTo(0, waterY + 13);
      for (let x = 0; x <= sw + 14; x += 14) {
        g.lineTo(x, this.sampleWaveY(x, t, waterY));
      }
      g.lineTo(sw, waterY + 13);
      g.closePath();
      g.fillPath();

      // Sparkling white foam highlights along wave crest
      g.lineStyle(2.2, 0xe0f7ff, 0.72);
      g.beginPath();
      for (let x = 0; x <= sw; x += 8) {
        const wy = this.sampleWaveY(x, t, waterY) + 0.5;
        if (x === 0) g.moveTo(x, wy);
        else g.lineTo(x, wy);
      }
      g.strokePath();

      // Expanding concentric water surface ripples
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const r = this.ripples[i];
        r.age += dt;
        if (r.age >= r.maxAge) {
          this.ripples.splice(i, 1);
          continue;
        }
        const p = r.age / r.maxAge;
        const rx = 6 + r.maxRadius * p;
        const ry = rx * 0.28;
        g.lineStyle(2 * (1 - p), 0xe0f7ff, (1 - p) * 0.85);
        g.strokeEllipse(r.x, r.y, rx * 2, ry * 2);
      }
    }

    private drawParabolicFishingLineAndHook(
      rodTipX: number,
      rodTipY: number,
      waterY: number,
      t: number,
      isReeling: boolean,
      isCaught: boolean,
      isWrong: boolean,
      hasAim: boolean,
    ): void {
      const lg = this.lineGraphics;
      const hg = this.hookGraphics;
      lg.clear();
      hg.clear();

      const hx = this.hookWorldX;
      const hy = this.hookWorldY;

      // Water surface intersection & red-white bobber position
      const bobberT = 0.34;
      const bobberX = rodTipX * (1 - bobberT) + hx * bobberT;
      const surfaceAtBobber = this.sampleWaveY(bobberX, t, waterY);
      const bobberDip = hasAim ? 3.5 + Math.sin(t * 7) * 1.4 : 0;
      const bobberY = Math.max(
        rodTipY + 10,
        Math.min(hy - 10, surfaceAtBobber + 2 + bobberDip),
      );

      this.bobberSprite.setVisible(this.snap.mode === "fishing" && !isCaught);
      if (!isCaught) {
        this.bobberSprite.setPosition(bobberX, bobberY);
        const tilt = Math.max(
          -0.35,
          Math.min(0.35, (hx - rodTipX) * 0.0016 + Math.sin(t * 2.8) * 0.06),
        );
        this.bobberSprite.setRotation(this.snap.reducedMotion ? 0 : tilt);
      }

      // Parabolic catenary line: dynamic sag when exploring, taut vibration when reeling, whip recoil on wrong!
      const dist = Math.hypot(hx - rodTipX, hy - rodTipY);
      const slackSag =
        isReeling || isCaught
          ? 2 + Math.sin(t * 36) * 1.4
          : isWrong
            ? 20 + Math.sin(t * 24) * 5
            : Math.min(26, 11 + dist * 0.06);

      const ctrlX =
        isReeling || isCaught
          ? (rodTipX + hx) * 0.5
          : rodTipX * 0.38 + hx * 0.62 - this.hookVelX * 0.025;
      const ctrlY =
        (rodTipY + (hy - 8)) * 0.5 +
        slackSag -
        Math.max(-14, Math.min(14, this.hookVelY * 0.02));

      // Subtle underwater line glow + crisp foreground line
      lg.lineStyle(isReeling ? 3.8 : 3, 0x38bdf8, 0.24);
      this.traceQuadratic(lg, rodTipX, rodTipY, ctrlX, ctrlY, hx, hy - 8, 22);

      lg.lineStyle(isReeling ? 2.3 : 1.8, 0xe0f2fe, 0.94);
      this.traceQuadratic(lg, rodTipX, rodTipY, ctrlX, ctrlY, hx, hy - 8, 22);

      // Gleaming J-Hook, Golden Star-Bait & Sonar Lock Ring
      if (hasAim) {
        const lockR = 14.5 + (this.snap.reducedMotion ? 0 : Math.sin(t * 6) * 1.5);
        hg.fillStyle(0xfde047, 0.16);
        hg.fillCircle(hx, hy, lockR);
        hg.lineStyle(1.6, 0xfde047, 0.92);
        drawDashedCircle(hg, hx, hy, lockR, 10, 0.56, t * 1.5);
      }

      // Hook eye & J-curve shank
      hg.fillStyle(0x94a3b8, 1);
      hg.fillCircle(hx, hy - 8, 2.4);
      hg.lineStyle(2.6, 0xf8fafc, 1);
      hg.beginPath();
      hg.moveTo(hx, hy - 6);
      hg.lineTo(hx, hy + 3.8);
      hg.arc(hx - 5.2, hy + 3.8, 5.2, 0, Math.PI, false);
      hg.lineTo(hx - 7.6, hy + 2.2);
      hg.strokePath();

      // Golden Star-Bait Lure (when fish not yet caught)
      if (!isCaught) {
        const baitX = hx - 5;
        const baitY = hy + 3.2;
        const spin = this.snap.reducedMotion ? 0 : Math.sin(t * 3.5) * 0.22;
        hg.fillStyle(0xfde047, 0.28);
        hg.fillCircle(baitX, baitY, 7.5);
        hg.fillStyle(0xfde047, 1);
        hg.lineStyle(1, 0xf59e0b, 1);
        hg.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? 5.6 : 2.5;
          const a = spin + (i * Math.PI) / 5 - Math.PI / 2;
          const px = baitX + Math.cos(a) * r;
          const py = baitY + Math.sin(a) * r;
          if (i === 0) hg.moveTo(px, py);
          else hg.lineTo(px, py);
        }
        hg.closePath();
        hg.fillPath();
        hg.strokePath();
      } else {
        // Smooth curved surface water crown splash arcs at waterY above the caught fish
        const splashY = waterY + 2;
        hg.lineStyle(2.8, 0xe0f7ff, 0.92);
        this.traceQuadratic(hg, hx - 36, splashY + 3, hx - 22, splashY - 14, hx - 10, splashY + 1, 10);
        this.traceQuadratic(hg, hx - 12, splashY + 1, hx, splashY - 19, hx + 12, splashY + 1, 10);
        this.traceQuadratic(hg, hx + 10, splashY + 1, hx + 22, splashY - 14, hx + 36, splashY + 3, 10);
        hg.fillStyle(0xe0f7ff, 0.95);
        hg.fillCircle(hx - 27, splashY - 11, 2.6);
        hg.fillCircle(hx + 27, splashY - 11, 2.6);
        hg.fillStyle(0xfde047, 1);
        hg.fillCircle(hx, splashY - 15, 3);
      }
    }

    private traceQuadratic(
      g: PhaserTypes.GameObjects.Graphics,
      x0: number,
      y0: number,
      cx: number,
      cy: number,
      x1: number,
      y1: number,
      segments: number,
    ): void {
      g.beginPath();
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const mt = 1 - t;
        const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
        const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokePath();
    }

    /* ================= INTERSTELLAR LAUNCH SCENE UPDATE ================= */

    private stepSpace(tSec: number, dt: number): void {
      const {
        stageSize,
        reducedMotion,
        entities,
        phase,
        feedbackState,
        effectiveTargetIndex,
      } = this.snap;
      const sw = stageSize.w;
      const sh = stageSize.h;
      const animT = reducedMotion ? 0 : tSec;

      this.drawSpaceEnvironment(sw, sh, animT, dt);

      const metrics = getEntityArtMetrics("space_launch", stageSize);
      const baseScale = metrics.artW / 112 / this.dpr;
      const planetSphereR = metrics.artW * (26 / 112);

      // Update interactive planet containers
      for (let i = 0; i < entities.length; i++) {
        const item = entities[i];
        const node = this.planetNodes[i];
        if (!node) continue;

        const baseX = (item.spot.x / 100) * sw;
        const baseY = (item.spot.y / 100) * sh + metrics.artCenterOffsetY;

        let floatX = 0;
        let floatY = 0;
        if (!reducedMotion) {
          floatY = Math.sin(animT * (1.35 + (i % 2) * 0.25) + i * 1.9) * 2.8;
          if (node.wrongPulseT > 0) {
            node.wrongPulseT = Math.max(0, node.wrongPulseT - dt);
            const decay = node.wrongPulseT / 0.56;
            floatX = Math.sin(node.wrongPulseT * 44) * 7.5 * decay;
          }
        }

        const stateScale =
          item.state === "aimed"
            ? 1.06
            : item.state === "right"
              ? 1.05
              : item.state === "solution"
                ? 1.05
                : 1;
        const sc = baseScale * stateScale;

        node.container.setPosition(baseX + floatX, baseY + floatY);
        node.container.setAlpha(item.state === "dimmed" ? 0.48 : 1);
        node.container.setDepth(
          item.state === "right" || item.state === "solution"
            ? 36
            : item.state === "aimed"
              ? 34
              : 30,
        );

        node.core.setScale(sc);
        node.ringBack?.setScale(sc);
        node.ringFront?.setScale(sc);

        // 3D elliptical orbiting mini-moon passing behind & in front of non-ringed planets!
        if (!node.hasRing && node.moonBack && node.moonFront) {
          const orbitA = reducedMotion
            ? (i % 2 === 0 ? 0.7 : 2.4)
            : animT * (1.25 + (i % 3) * 0.22) + i * 2.1;
          const rx = planetSphereR * 1.44 * stateScale;
          const ry = planetSphereR * 0.46 * stateScale;
          const tilt = -0.28;
          const ox = Math.cos(orbitA) * rx;
          const oy = Math.sin(orbitA) * ry;
          const mx = ox * Math.cos(tilt) - oy * Math.sin(tilt);
          const my = ox * Math.sin(tilt) + oy * Math.cos(tilt);
          const inFront = Math.sin(orbitA) >= 0;
          const depthScale = sc * (0.9 + Math.sin(orbitA) * 0.14);

          node.moonFront.setVisible(inFront).setPosition(mx, my).setScale(depthScale);
          node.moonBack.setVisible(!inFront).setPosition(mx, my).setScale(depthScale);
        }

        // Planted Zhiya golden-emerald sprout flag on correct landing
        if (item.state === "right") {
          node.flagPopT = reducedMotion
            ? 1
            : Math.min(1, node.flagPopT + dt * 3.6);
          const overshoot =
            node.flagPopT < 1
              ? 1 + Math.sin(node.flagPopT * Math.PI) * 0.28
              : 1;
          const flagSide = item.spot.y < 29 ? (item.spot.x > 50 ? 1 : -1) : 1;
          node.flag
            .setVisible(true)
            .setPosition(
              flagSide * planetSphereR * 0.44 * stateScale,
              -planetSphereR * 0.78 * stateScale,
            )
            .setScale(
              (flagSide >= 0 ? 1 : -1) * sc * node.flagPopT * overshoot,
              sc * node.flagPopT * overshoot,
            );
        } else {
          node.flag.setVisible(false);
          node.flagPopT = 0;
        }

        // Planet radar reticle, solution beacon, magnetic shield & shockwave
        if (item.state === "right" && node.shockwaveT > 0 && node.shockwaveT < 1) {
          node.shockwaveT = Math.min(1, node.shockwaveT + dt * 1.55);
        } else if (item.state !== "right") {
          node.shockwaveT = 0;
        }

        this.drawPlanetFx(
          node.backFx,
          node.frontFx,
          item.state,
          planetSphereR * stateScale,
          animT,
          node.shockwaveT,
        );
      }

      // Trajectory beam, launchpad gantry & Explorer Rocket kinematics
      const padX = (PAD_POS.x / 100) * sw;
      const padY = (PAD_POS.y / 100) * sh;

      const targetItem =
        effectiveTargetIndex !== null && entities[effectiveTargetIndex]
          ? entities[effectiveTargetIndex]
          : null;
      const targetX = targetItem ? (targetItem.spot.x / 100) * sw : padX;
      const targetY = targetItem
        ? (targetItem.spot.y / 100) * sh + metrics.artCenterOffsetY
        : padY - 120;

      // Subtle ballistic curve control point bowing outward for natural orbital arc
      const dx = targetX - padX;
      const dy = targetY - padY;
      const curveCtrlX = padX + dx * 0.42;
      const curveCtrlY = padY + dy * 0.62 - Math.min(34, Math.abs(dx) * 0.12);

      const isFlying = phase === "acting" || phase === "awaiting";
      const isLanded = feedbackState === "correct" && !!targetItem;
      const isBounced = feedbackState === "wrong" && !!targetItem;

      // Mechanical gantry clamp animation
      const clampGoal = targetItem || isFlying || isLanded ? 1 : 0;
      this.clampOpen = reducedMotion
        ? clampGoal
        : this.clampOpen + (clampGoal - this.clampOpen) * (1 - Math.exp(-12 * dt));

      const sg = this.spaceOverlayGraphics;
      sg.clear();

      // Curved trajectory aiming beam
      if (targetItem && !isLanded) {
        const beamColor = isBounced ? 0xfb7185 : 0x38bdf8;
        sg.lineStyle(4.2, beamColor, 0.18);
        this.traceQuadratic(
          sg,
          padX,
          padY - 8,
          curveCtrlX,
          curveCtrlY,
          targetX,
          targetY,
          24,
        );
        sg.lineStyle(2.3, beamColor, 0.84);
        drawDashedQuadratic(
          sg,
          padX,
          padY - 8,
          curveCtrlX,
          curveCtrlY,
          targetX,
          targetY,
          7,
          6,
          animT * 38,
        );
      }

      // Orbital Launchpad Gantry
      const gantryY = padY + 13;
      const padAccent = targetItem ? 0xfde047 : 0x38bdf8;
      sg.fillStyle(0x1e293b, 0.96);
      sg.fillEllipse(padX, gantryY + 4, 86, 21);
      sg.lineStyle(2.2, padAccent, 0.92);
      sg.strokeEllipse(padX, gantryY + 4, 86, 21);

      sg.fillStyle(targetItem ? 0xfbbf24 : 0x38bdf8, targetItem ? 0.32 : 0.2);
      sg.fillEllipse(padX, gantryY + 4, 52, 11.5);

      // Articulated gantry clamps swinging open
      const clampSpread = 21 + this.clampOpen * 6;
      const clampElbow = 16 + this.clampOpen * 19;
      const clampTip = 11 + this.clampOpen * 18;
      sg.lineStyle(3, 0x94a3b8, 1);
      for (const sign of [-1, 1]) {
        sg.beginPath();
        sg.moveTo(padX + sign * clampSpread, gantryY + 2);
        sg.lineTo(padX + sign * clampElbow, gantryY - 14);
        sg.lineTo(padX + sign * clampTip, gantryY - 15.5);
        sg.strokePath();
      }

      // Explorer Rocket state & propulsion particles
      const rocketDisplayW = Math.min(58, Math.max(44, sw * 0.076));
      const rocketBaseScale = rocketDisplayW / 68 / this.dpr;

      let goalX = padX;
      let goalY = padY - 3;
      let goalAngle = targetItem
        ? (Math.atan2(curveCtrlX - padX, padY - curveCtrlY) * 180) / Math.PI
        : 0;
      let goalScale = 1;
      let thrustMode: "idle" | "ready" | "full" = targetItem ? "ready" : "idle";

      if (isFlying && targetItem) {
        this.flightProgress = reducedMotion
          ? 0.92
          : Math.min(0.95, this.flightProgress + dt * 3.5);
        const u = 1 - Math.pow(1 - this.flightProgress, 2.1);
        const mu = 1 - u;
        // Stop cleanly at planet outer rim on arrival
        const rimStopX =
          targetX - (dx / Math.max(1, Math.hypot(dx, dy))) * (planetSphereR * 0.65);
        const rimStopY =
          targetY - (dy / Math.max(1, Math.hypot(dx, dy))) * (planetSphereR * 0.65);
        goalX = mu * mu * padX + 2 * mu * u * curveCtrlX + u * u * rimStopX;
        goalY = mu * mu * (padY - 3) + 2 * mu * u * curveCtrlY + u * u * rimStopY;

        const tx = 2 * mu * (curveCtrlX - padX) + 2 * u * (rimStopX - curveCtrlX);
        const ty =
          2 * mu * (curveCtrlY - (padY - 3)) + 2 * u * (rimStopY - curveCtrlY);
        goalAngle = (Math.atan2(tx, -ty) * 180) / Math.PI;
        goalScale = 0.88;
        thrustMode = "full";
      } else if (isLanded && targetItem) {
        // Land neatly on planet crown/shoulder so rocket never leaves stage top & never touches badge below!
        const isHighPlanet = targetItem.spot.y < 31;
        const dockAngleDeg = isHighPlanet
          ? targetItem.spot.x >= 50
            ? -42
            : 42
          : 0;
        const dockRad = (dockAngleDeg * Math.PI) / 180;
        const standDist = planetSphereR * 0.9 + rocketDisplayW * 0.18;
        goalX = targetX + Math.sin(dockRad) * standDist;
        goalY = targetY - Math.cos(dockRad) * standDist;
        goalAngle = dockAngleDeg;
        goalScale = 0.68;
        thrustMode = "idle";
      } else if (isBounced && targetItem) {
        goalX = padX + dx * 0.5;
        goalY = padY + dy * 0.5;
        const baseAim = (Math.atan2(dx, -dy) * 180) / Math.PI;
        goalAngle =
          baseAim +
          (baseAim >= 0 ? 30 : -30) +
          (reducedMotion ? 0 : Math.sin(animT * 7) * 5);
        goalScale = 0.85;
        thrustMode = "idle";
      } else if (!reducedMotion) {
        // Gentle engine idle hover on launchpad
        goalY += Math.sin(animT * 3.4) * 1.4;
      }

      if (!this.rocketReady || reducedMotion || isFlying) {
        const lerp = isFlying && !reducedMotion ? Math.min(1, dt * 24) : 1;
        this.rocketX = this.rocketReady
          ? this.rocketX + (goalX - this.rocketX) * lerp
          : goalX;
        this.rocketY = this.rocketReady
          ? this.rocketY + (goalY - this.rocketY) * lerp
          : goalY;
        this.rocketAngleDeg = goalAngle;
        this.rocketScale = goalScale;
        this.rocketReady = true;
      } else {
        const k = 1 - Math.exp(-13 * dt);
        this.rocketX += (goalX - this.rocketX) * k;
        this.rocketY += (goalY - this.rocketY) * k;
        this.rocketAngleDeg += (goalAngle - this.rocketAngleDeg) * k;
        this.rocketScale += (goalScale - this.rocketScale) * k;
      }

      this.rocketSprite
        .setTexture(isBounced ? "adv-rocket-bounced" : "adv-rocket-normal")
        .setScale(rocketBaseScale * this.rocketScale);
      this.rocketContainer
        .setPosition(this.rocketX, this.rocketY)
        .setAngle(this.rocketAngleDeg);

      // Emit glowing propulsion flame & stardust trail during rocket flight
      if (isFlying && !reducedMotion) {
        this.trailEmitCarry += dt * 48;
        const rad = (this.rocketAngleDeg * Math.PI) / 180;
        const tailDist = rocketDisplayW * 0.34 * this.rocketScale;
        const exhaustX = this.rocketX - Math.sin(rad) * tailDist;
        const exhaustY = this.rocketY + Math.cos(rad) * tailDist;
        while (this.trailEmitCarry >= 1) {
          this.trailEmitCarry -= 1;
          this.rocketFlameEmitter.emitParticleAt(
            exhaustX + (Math.random() - 0.5) * 4,
            exhaustY + (Math.random() - 0.5) * 4,
            1,
          );
          if (Math.random() < 0.55) {
            this.stardustEmitter.emitParticleAt(
              exhaustX + (Math.random() - 0.5) * 10,
              exhaustY + (Math.random() - 0.5) * 10,
              1,
            );
          }
        }
      }

      // Draw dynamic thruster flame & bounced dizzy stars on rocket container
      this.drawRocketLocalFx(
        thrustMode,
        isBounced,
        rocketDisplayW * this.rocketScale,
        animT,
      );
    }

    private drawSpaceEnvironment(
      sw: number,
      sh: number,
      t: number,
      dt: number,
    ): void {
      const g = this.bgGraphics;
      const mg = this.midGraphics;
      g.clear();
      mg.clear();

      // Distant rotating spiral galaxy swirl
      const gx = sw * 0.5;
      const gy = sh * 0.35;
      const galAngle = -0.24 + t * 0.04;
      g.save();
      g.translateCanvas(gx, gy);
      g.rotateCanvas(galAngle);
      g.fillStyle(0xc084fc, 0.18);
      g.fillEllipse(0, 0, 128, 36);
      g.fillStyle(0xf0abfc, 0.22);
      g.fillEllipse(0, 0, 72, 20);
      g.fillStyle(0xfffbeb, 0.28);
      g.fillEllipse(0, 0, 26, 9);
      g.restore();

      // Multi-layer twinkling starfield & 4-point diamond stars
      for (const s of SPACE_STARS) {
        const sx = s.rx * sw;
        const sy = s.ry * sh;
        const twinkle = this.snap.reducedMotion
          ? 0.82
          : 0.36 + (Math.sin(t * s.speed + s.phase) * 0.5 + 0.5) * 0.64;
        if (s.diamond) {
          const arm = 6.5 * s.r * (0.85 + twinkle * 0.25);
          g.fillStyle(0xfde68a, twinkle);
          g.beginPath();
          g.moveTo(sx, sy - arm);
          g.lineTo(sx + arm * 0.22, sy - arm * 0.22);
          g.lineTo(sx + arm, sy);
          g.lineTo(sx + arm * 0.22, sy + arm * 0.22);
          g.lineTo(sx, sy + arm);
          g.lineTo(sx - arm * 0.22, sy + arm * 0.22);
          g.lineTo(sx - arm, sy);
          g.lineTo(sx - arm * 0.22, sy - arm * 0.22);
          g.closePath();
          g.fillPath();
        } else {
          g.fillStyle(0xf8fafc, twinkle);
          g.fillCircle(sx, sy, s.r * (0.88 + twinkle * 0.2));
        }
      }

      // Top-sky progress constellation reflecting matchedCount / totalCount
      const total = Math.max(1, this.snap.totalCount);
      const span = Math.min(200, Math.min(sw * 0.48, total * 38));
      const startX = sw * 0.5 - span * 0.5;
      const nodes: { x: number; y: number; lit: boolean }[] = [];
      for (let i = 0; i < total; i++) {
        const nx = total === 1 ? sw * 0.5 : startX + (i * span) / (total - 1);
        const ny = 18 + (i % 2 === 0 ? 0 : 7);
        nodes.push({ x: nx, y: ny, lit: i < this.snap.matchedCount });
      }
      if (nodes.length > 1) {
        g.lineStyle(1.5, 0x94a3b8, 0.34);
        g.beginPath();
        nodes.forEach((n, idx) => {
          if (idx === 0) g.moveTo(n.x, n.y);
          else g.lineTo(n.x, n.y);
        });
        g.strokePath();
      }
      for (const n of nodes) {
        if (n.lit) {
          g.lineStyle(1.3, 0xfde047, 0.5);
          g.strokeCircle(n.x, n.y, 8.2);
          g.fillStyle(0xfde047, 1);
          g.fillCircle(n.x, n.y, 4.8);
        } else {
          g.fillStyle(0x475569, 0.65);
          g.fillCircle(n.x, n.y, 3);
        }
      }

      // Periodic streaking comet across deep space
      if (!this.snap.reducedMotion) {
        if (!this.cometActive) {
          this.cometTimer -= dt;
          if (this.cometTimer <= 0) {
            this.cometActive = true;
            this.cometX = sw * 0.86;
            this.cometY = sh * 0.13;
          }
        } else {
          this.cometX -= 185 * dt;
          this.cometY += 68 * dt;
          mg.lineStyle(3, 0x38bdf8, 0.25);
          mg.beginPath();
          mg.moveTo(this.cometX, this.cometY);
          mg.lineTo(this.cometX + 54, this.cometY - 20);
          mg.strokePath();

          mg.lineStyle(2.2, 0xfde047, 0.82);
          mg.beginPath();
          mg.moveTo(this.cometX, this.cometY);
          mg.lineTo(this.cometX + 32, this.cometY - 12);
          mg.strokePath();
          mg.fillStyle(0xfffbeb, 0.96);
          mg.fillCircle(this.cometX, this.cometY, 3.1);

          if (this.cometX < sw * 0.18 || this.cometY > sh * 0.62) {
            this.cometActive = false;
            this.cometTimer = 4.8 + Math.random() * 3.5;
          }
        }
      }

      // Curved planetary moon-base horizon, craters, habitat dome & sweeping radar dish
      const horizonApexY = sh - 46;
      const horizonEdgeY = sh - 18;
      g.fillStyle(0x19285c, 0.96);
      g.beginPath();
      g.moveTo(-10, sh + 4);
      for (let i = 0; i <= 28; i++) {
        const u = i / 28;
        const hx = -10 + (sw + 20) * u;
        const parabola = Math.pow((u - 0.5) * 2, 2);
        const hy = horizonApexY + (horizonEdgeY - horizonApexY) * parabola;
        g.lineTo(hx, hy);
      }
      g.lineTo(sw + 10, sh + 4);
      g.closePath();
      g.fillPath();

      // Atmospheric blue horizon rim glow
      g.lineStyle(2, 0x60a5fa, 0.4);
      g.beginPath();
      for (let i = 0; i <= 28; i++) {
        const u = i / 28;
        const hx = -10 + (sw + 20) * u;
        const parabola = Math.pow((u - 0.5) * 2, 2);
        const hy = horizonApexY + (horizonEdgeY - horizonApexY) * parabola;
        if (i === 0) g.moveTo(hx, hy);
        else g.lineTo(hx, hy);
      }
      g.strokePath();

      // Lunar craters
      g.fillStyle(0x0f1a42, 0.72);
      g.fillEllipse(sw * 0.23, sh - 16, 40, 10);
      g.fillEllipse(sw * 0.77, sh - 15, 46, 11);

      // Left mini space habitat dome
      const domeX = Math.max(46, sw * 0.14);
      const domeY = sh - 22;
      g.fillStyle(0x38bdf8, 0.38);
      g.beginPath();
      g.arc(domeX, domeY, 15, Math.PI, 0, false);
      g.closePath();
      g.fillPath();
      g.fillStyle(0x64748b, 1);
      g.fillRoundedRect(domeX - 19, domeY - 1, 38, 5.5, 2.5);
      g.fillStyle(0xfde047, 0.95);
      g.fillCircle(domeX - 5, domeY - 5, 2);
      g.fillCircle(domeX + 5, domeY - 5, 2);

      // Right sweeping radar dish
      const radX = Math.min(sw - 46, sw * 0.86);
      const radY = sh - 21;
      g.fillStyle(0x64748b, 1);
      g.fillRoundedRect(radX - 2.5, radY - 12, 5, 12, 2);
      g.lineStyle(2.6, 0x94a3b8, 1);
      g.beginPath();
      g.moveTo(radX - 8, radY);
      g.lineTo(radX + 8, radY);
      g.strokePath();

      const sweep = this.snap.reducedMotion ? -0.1 : Math.sin(t * 1.35) * 0.28;
      g.save();
      g.translateCanvas(radX, radY - 12);
      g.rotateCanvas(sweep);
      g.lineStyle(2.8, 0x93c5fd, 1);
      g.beginPath();
      g.arc(0, -8, 12, 0.25, Math.PI - 0.25, false);
      g.strokePath();
      g.lineStyle(1.8, 0xfde047, 1);
      g.beginPath();
      g.moveTo(0, -1);
      g.lineTo(0, -11);
      g.strokePath();
      g.fillStyle(0xfde047, 1);
      g.fillCircle(0, -12, 2.3);
      g.restore();
    }

    private drawPlanetFx(
      backG: PhaserTypes.GameObjects.Graphics,
      frontG: PhaserTypes.GameObjects.Graphics,
      state: EntityVisualState,
      radius: number,
      t: number,
      shockwaveT: number,
    ): void {
      backG.clear();
      frontG.clear();

      if (state === "solution") {
        const pulse = 1 + Math.sin(t * 4.4) * 0.055;
        backG.fillStyle(0xfacc15, 0.16);
        backG.fillCircle(0, 0, radius * 1.38 * pulse);
        backG.lineStyle(2.4, 0xfde047, 0.95);
        drawDashedCircle(backG, 0, 0, radius * 1.38 * pulse, 14, 0.6, t * 0.85);
        backG.lineStyle(1.5, 0x34d399, 0.72);
        backG.strokeCircle(0, 0, radius * 1.56 * pulse);
      }

      if (state === "aimed") {
        const spin = t * 0.95;
        frontG.lineStyle(2.2, 0xfde047, 0.94);
        drawDashedCircle(frontG, 0, 0, radius * 1.32, 12, 0.56, spin);

        // Corner radar brackets
        const b = radius * 1.34;
        const arm = Math.max(6, radius * 0.3);
        frontG.lineStyle(2.3, 0x38bdf8, 0.95);
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            frontG.beginPath();
            frontG.moveTo(sx * (b - arm), sy * b);
            frontG.lineTo(sx * b, sy * b);
            frontG.lineTo(sx * b, sy * (b - arm));
            frontG.strokePath();
          }
        }
      } else if (state === "wrong") {
        frontG.fillStyle(0xf43f5e, 0.22);
        frontG.fillCircle(0, 0, radius * 1.35);
        frontG.lineStyle(2.8, 0xfb7185, 0.95);
        drawDashedCircle(frontG, 0, 0, radius * 1.36, 12, 0.68, -t * 1.8);
      } else if (state === "right" && shockwaveT > 0 && shockwaveT < 1) {
        const r = radius * (0.7 + shockwaveT * 1.25);
        frontG.lineStyle(3 * (1 - shockwaveT), 0x34d399, 1 - shockwaveT);
        frontG.strokeCircle(0, 0, r);
      }
    }

    private drawRocketLocalFx(
      thrust: "idle" | "ready" | "full",
      isBounced: boolean,
      displayW: number,
      t: number,
    ): void {
      const fg = this.rocketFlameGraphics;
      const xg = this.rocketFxGraphics;
      fg.clear();
      xg.clear();

      const unit = displayW / 68;

      if (!isBounced && thrust !== "idle") {
        const flicker = this.snap.reducedMotion
          ? 1
          : 0.88 + Math.sin(t * 48) * 0.14 + Math.cos(t * 31) * 0.08;
        const nozzleY = 16 * unit;
        const outerLen = (thrust === "full" ? 29 : 14) * unit * flicker;
        const outerHalfW = (thrust === "full" ? 9.5 : 6.5) * unit;

        fg.fillStyle(0xf97316, 0.92);
        fg.beginPath();
        fg.moveTo(-outerHalfW, nozzleY);
        fg.lineTo(0, nozzleY + outerLen);
        fg.lineTo(outerHalfW, nozzleY);
        fg.closePath();
        fg.fillPath();

        fg.fillStyle(0xfde047, 0.96);
        fg.beginPath();
        fg.moveTo(-outerHalfW * 0.6, nozzleY);
        fg.lineTo(0, nozzleY + outerLen * 0.7);
        fg.lineTo(outerHalfW * 0.6, nozzleY);
        fg.closePath();
        fg.fillPath();
      }

      if (isBounced) {
        // Orbiting cartoon dizzy stars around rocket nosecone
        const noseY = -36 * unit;
        for (let k = 0; k < 2; k++) {
          const a = t * 5.2 + k * Math.PI;
          const sx = Math.cos(a) * 19 * unit;
          const sy = noseY + Math.sin(a) * 5.5 * unit;
          xg.fillStyle(0xfde047, 1);
          xg.beginPath();
          for (let i = 0; i < 10; i++) {
            const r = (i % 2 === 0 ? 5.2 : 2.3) * unit;
            const pa = (i * Math.PI) / 5 - Math.PI / 2;
            const px = sx + Math.cos(pa) * r;
            const py = sy + Math.sin(pa) * r;
            if (i === 0) xg.moveTo(px, py);
            else xg.lineTo(px, py);
          }
          xg.closePath();
          xg.fillPath();
        }
      }
    }
  }

  const initW = Math.max(240, Math.round(latestSnapshot.stageSize.w));
  const initH = Math.max(200, Math.round(latestSnapshot.stageSize.h));
  const initDpr = getDpr();

  let sceneInstance: AdventureScene | null = null;
  const scene = new AdventureScene();
  sceneInstance = scene;

  let game: PhaserTypes.Game;
  try {
    game = new Phaser.Game({
      type: Phaser.CANVAS,
      parent: host,
      width: initW * initDpr,
      height: initH * initDpr,
      transparent: true,
      banner: false,
      autoFocus: false,
      input: false,
      audio: { noAudio: true },
      scale: {
        mode: Phaser.Scale.NONE,
        expandParent: false,
      },
      scene: [scene],
    });
  } catch {
    return null;
  }

  if (disposed) {
    game.destroy(true);
    return null;
  }

  return {
    updateSnapshot(snapshot: AdventureSceneSnapshot) {
      latestSnapshot = snapshot;
      if (disposed || !sceneInstance) return;
      sceneInstance.syncFromSnapshot(snapshot, false);
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      sceneInstance = null;
      try {
        game.destroy(true);
      } catch {
        /* ignore Phaser teardown edge errors */
      }
      while (host.firstChild) {
        host.removeChild(host.firstChild);
      }
    },
  };
}
