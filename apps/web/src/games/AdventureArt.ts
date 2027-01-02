import type Phaser from "phaser";

export type FishExpr = "normal" | "aimed" | "correct" | "wrong";
export type OtterExpr = "normal" | "caught" | "wrong";
export type RocketExpr = "normal" | "bounced";

export const FISH_PALETTES = [
  {
    a: "#ffb25b",
    b: "#f95738",
    belly: "#ffd7a8",
    fin: "#fde047",
    stripe: "#fff7ed",
  },
  {
    a: "#4ade80",
    b: "#0d9488",
    belly: "#a7f3d0",
    fin: "#fde047",
    stripe: "#ccfbf1",
  },
  {
    a: "#c084fc",
    b: "#6d4aff",
    belly: "#e9d5ff",
    fin: "#facc15",
    stripe: "#ede9fe",
  },
  {
    a: "#fde047",
    b: "#ea580c",
    belly: "#fef08a",
    fin: "#38bdf8",
    stripe: "#fef9c3",
  },
] as const;

export const PLANET_WORLDS = [
  {
    a: "#ffc478",
    b: "#dc4c32",
    deep: "#9a2b1d",
    band: "#fde68a",
    ring: "#fef08a",
    hasRing: true,
  },
  {
    a: "#67e8f9",
    b: "#1d4ed8",
    deep: "#172554",
    band: "#a7f3d0",
    ring: "#7dd3fc",
    hasRing: false,
  },
  {
    a: "#d8b4fe",
    b: "#6d28d9",
    deep: "#3b0764",
    band: "#f5d0fe",
    ring: "#e9d5ff",
    hasRing: false,
  },
  {
    a: "#6ee7b7",
    b: "#047857",
    deep: "#064e3b",
    band: "#fde047",
    ring: "#6ee7b7",
    hasRing: true,
  },
] as const;

function makeCanvas(
  textures: Phaser.Textures.TextureManager,
  key: string,
  logicalW: number,
  logicalH: number,
  dpr: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): void {
  if (textures.exists(key)) {
    textures.remove(key);
  }
  const pw = Math.max(2, Math.round(logicalW * dpr));
  const ph = Math.max(2, Math.round(logicalH * dpr));
  const canvasTex = textures.createCanvas(key, pw, ph);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();
  ctx.save();
  ctx.clearRect(0, 0, pw, ph);
  ctx.scale(dpr, dpr);
  draw(ctx);
  ctx.restore();
  canvasTex.refresh();
}

function drawStarPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points = 5,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / points - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function registerParticleTextures(
  textures: Phaser.Textures.TextureManager,
  dpr: number,
): void {
  // Translucent glossy sea bubble
  makeCanvas(textures, "adv-part-bubble", 24, 24, dpr, (ctx) => {
    const g = ctx.createRadialGradient(9, 8, 1.5, 12, 12, 10);
    g.addColorStop(0, "rgba(255, 255, 255, 0.92)");
    g.addColorStop(0.35, "rgba(224, 247, 255, 0.45)");
    g.addColorStop(0.82, "rgba(125, 211, 252, 0.25)");
    g.addColorStop(1, "rgba(255, 255, 255, 0.72)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(12, 12, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
    ctx.beginPath();
    ctx.ellipse(8.5, 8, 2.5, 1.5, -0.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Crisp water splash droplet
  makeCanvas(textures, "adv-part-droplet", 20, 20, dpr, (ctx) => {
    const g = ctx.createLinearGradient(10, 2, 10, 18);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.55, "#bae6fd");
    g.addColorStop(1, "#38bdf8");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(10, 2);
    ctx.quadraticCurveTo(16.5, 10, 14.5, 14.2);
    ctx.arc(10, 13.5, 4.8, 0.15, Math.PI - 0.15);
    ctx.quadraticCurveTo(3.5, 10, 10, 2);
    ctx.fill();
  });

  // Golden 5-point celebratory star
  makeCanvas(textures, "adv-part-star", 26, 26, dpr, (ctx) => {
    const g = ctx.createRadialGradient(11, 10, 1, 13, 13, 12);
    g.addColorStop(0, "#fffbeb");
    g.addColorStop(0.45, "#fde047");
    g.addColorStop(1, "#f59e0b");
    drawStarPolygon(ctx, 13, 13, 11, 4.8, 5);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = 1;
    ctx.stroke();
  });

  // Four-point cosmic stardust / diamond sparkle
  makeCanvas(textures, "adv-part-spark", 22, 22, dpr, (ctx) => {
    const g = ctx.createRadialGradient(11, 11, 0.5, 11, 11, 10);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.4, "#fef08a");
    g.addColorStop(1, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(11, 11, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#fffbeb";
    const p = new Path2D(
      "M11 1.5 Q12.3 9.7 20.5 11 Q12.3 12.3 11 20.5 Q9.7 12.3 1.5 11 Q9.7 9.7 11 1.5 Z",
    );
    ctx.fill(p);
  });

  // Soft volumetric rocket exhaust / smoke puff
  makeCanvas(textures, "adv-part-smoke", 32, 32, dpr, (ctx) => {
    const g = ctx.createRadialGradient(14, 13, 2, 16, 16, 14.5);
    g.addColorStop(0, "rgba(255, 255, 255, 0.92)");
    g.addColorStop(0.5, "rgba(226, 232, 240, 0.65)");
    g.addColorStop(1, "rgba(148, 163, 184, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(16, 16, 14.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Warm thruster flame / plasma core particle
  makeCanvas(textures, "adv-part-flame", 24, 24, dpr, (ctx) => {
    const g = ctx.createRadialGradient(12, 12, 1, 12, 12, 11);
    g.addColorStop(0, "#fffbeb");
    g.addColorStop(0.38, "#fde047");
    g.addColorStop(0.72, "#fb923c");
    g.addColorStop(1, "rgba(244, 63, 94, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(12, 12, 11, 0, Math.PI * 2);
    ctx.fill();
  });
}

function registerFishTextures(
  textures: Phaser.Textures.TextureManager,
  dpr: number,
): void {
  const exprs: FishExpr[] = ["normal", "aimed", "correct", "wrong"];

  for (let v = 0; v < FISH_PALETTES.length; v++) {
    const pal = FISH_PALETTES[v];

    // Wagging tail fin texture (pivoted at right edge x=30, y=22 in 34x44 box)
    makeCanvas(textures, `adv-fish-tail-${v}`, 34, 44, dpr, (ctx) => {
      const tg = ctx.createLinearGradient(4, 10, 30, 34);
      tg.addColorStop(0, "#fffbeb");
      tg.addColorStop(0.35, pal.fin);
      tg.addColorStop(1, pal.a);
      const tailPath = new Path2D("M30 22 L7 4 Q2 22 7 40 Z");
      ctx.fillStyle = tg;
      ctx.fill(tailPath);
      ctx.strokeStyle = "rgba(15, 23, 42, 0.2)";
      ctx.lineWidth = 1.25;
      ctx.stroke(tailPath);

      // Delicate fin rays
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(27, 22);
      ctx.lineTo(10, 13);
      ctx.moveTo(27, 22);
      ctx.lineTo(9, 22);
      ctx.moveTo(27, 22);
      ctx.lineTo(10, 31);
      ctx.stroke();
    });

    for (const expr of exprs) {
      makeCanvas(textures, `adv-fish-body-${v}-${expr}`, 124, 76, dpr, (ctx) => {
        // Dorsal fin
        const dorsal = new Path2D("M44 19 Q58 3 78 16 Q66 21 44 19 Z");
        ctx.fillStyle = pal.fin;
        ctx.fill(dorsal);
        ctx.strokeStyle = "rgba(15, 23, 42, 0.2)";
        ctx.lineWidth = 1.2;
        ctx.stroke(dorsal);

        // Ventral fin
        const ventral = new Path2D("M50 55 Q60 67 72 56 Z");
        ctx.save();
        ctx.globalAlpha = 0.94;
        ctx.fillStyle = pal.fin;
        ctx.fill(ventral);
        ctx.restore();

        // Plump fish body with rich gradient & belly highlight
        const bodyPath = new Path2D(
          "M26 38 C32 15, 86 12, 106 34 C110 38, 110 40, 106 44 C86 64, 32 61, 26 38 Z",
        );
        const bg = ctx.createLinearGradient(30, 14, 102, 62);
        bg.addColorStop(0, pal.a);
        bg.addColorStop(0.65, pal.b);
        bg.addColorStop(1, pal.b);
        ctx.fillStyle = bg;
        ctx.fill(bodyPath);

        // Clipped body details: soft belly glow, dorsal sheen & species markings
        ctx.save();
        ctx.clip(bodyPath);

        const bellyGrad = ctx.createLinearGradient(64, 42, 64, 63);
        bellyGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
        bellyGrad.addColorStop(1, pal.belly);
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = bellyGrad;
        ctx.fillRect(24, 40, 88, 25);

        ctx.globalAlpha = 0.26;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(68, 22, 26, 5.5, -0.06, 0, Math.PI * 2);
        ctx.fill();

        if (v % 2 === 0) {
          ctx.strokeStyle = pal.stripe;
          ctx.lineCap = "round";
          ctx.globalAlpha = 0.82;
          ctx.lineWidth = 5.6;
          ctx.stroke(new Path2D("M52 17 Q46 38 52 59"));
          ctx.globalAlpha = 0.68;
          ctx.lineWidth = 4.1;
          ctx.stroke(new Path2D("M71 16 Q66 38 71 59"));
        } else {
          ctx.strokeStyle = pal.stripe;
          ctx.lineCap = "round";
          ctx.globalAlpha = 0.8;
          ctx.lineWidth = 2.5;
          ctx.stroke(new Path2D("M46 33 Q54 27 60 33 M58 43 Q66 37 72 43"));
          ctx.globalAlpha = 0.55;
          ctx.stroke(new Path2D("M41 44 Q48 39 53 44"));
        }
        ctx.restore();

        // Crisp light rim around plump body
        ctx.strokeStyle = "rgba(255, 255, 255, 0.62)";
        ctx.lineWidth = 1.5;
        ctx.stroke(bodyPath);

        // Side pectoral fin
        const pectoral = new Path2D("M64 41 Q52 47 55 54 Q66 53 70 44 Z");
        ctx.fillStyle = pal.fin;
        ctx.fill(pectoral);
        ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
        ctx.lineWidth = 0.9;
        ctx.stroke(pectoral);

        // Rosy cheek
        ctx.save();
        ctx.globalAlpha = 0.8;
        ctx.fillStyle = "#fda4af";
        ctx.beginPath();
        ctx.arc(88, 43, 4.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Expressive eye
        if (expr === "correct") {
          ctx.strokeStyle = "#0f172a";
          ctx.lineWidth = 2.6;
          ctx.lineCap = "round";
          ctx.stroke(new Path2D("M84 31 Q89 24.5 94 31"));
        } else if (expr === "wrong") {
          ctx.strokeStyle = "#0f172a";
          ctx.lineWidth = 2.3;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(85, 27);
          ctx.lineTo(92, 34);
          ctx.moveTo(92, 27);
          ctx.lineTo(85, 34);
          ctx.stroke();
        } else {
          const isAimed = expr === "aimed";
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(89, 31, isAimed ? 6.3 : 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#0f172a";
          ctx.beginPath();
          ctx.arc(90.9, 31, isAimed ? 3.6 : 3.05, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(92.1, 29.3, 1.35, 0, Math.PI * 2);
          ctx.fill();
        }

        // Expressive mouth
        if (expr === "aimed") {
          ctx.fillStyle = "#7c2d12";
          ctx.strokeStyle = "#fff7ed";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(106, 39, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (expr === "correct") {
          ctx.strokeStyle = "#7c2d12";
          ctx.lineWidth = 2.3;
          ctx.lineCap = "round";
          ctx.stroke(new Path2D("M99 39 Q103 44.5 107 39"));
        } else {
          ctx.strokeStyle = "#431407";
          ctx.lineWidth = 2;
          ctx.lineCap = "round";
          ctx.stroke(new Path2D("M101 40 Q104 42.2 107 39"));
        }
      });
    }
  }

  // Ambient surface & deep minnow silhouettes (2 tones: near-surface silver-cyan & deep-sea teal)
  const minnowColors = [
    { body: "#bae6fd", fin: "#fef08a", eye: "#0c4a6e" },
    { body: "#38bdf8", fin: "#7dd3fc", eye: "#082f49" },
  ];
  minnowColors.forEach((mc, idx) => {
    makeCanvas(textures, `adv-minnow-${idx}`, 28, 14, dpr, (ctx) => {
      ctx.fillStyle = mc.fin;
      ctx.beginPath();
      ctx.moveTo(7, 7);
      ctx.lineTo(1, 2.5);
      ctx.lineTo(2.5, 7);
      ctx.lineTo(1, 11.5);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = mc.body;
      ctx.beginPath();
      ctx.ellipse(16, 7, 9.5, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
      ctx.beginPath();
      ctx.ellipse(17, 5.2, 5.5, 1.3, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = mc.eye;
      ctx.beginPath();
      ctx.arc(21.5, 6.2, 1.1, 0, Math.PI * 2);
      ctx.fill();
    });
  });
}

function registerOtterBoatTextures(
  textures: Phaser.Textures.TextureManager,
  dpr: number,
): void {
  const exprs: OtterExpr[] = ["normal", "caught", "wrong"];
  // Anchor center of boat hull water-contact is (60, 44) inside 120x66 canvas
  for (const expr of exprs) {
    makeCanvas(textures, `adv-otter-boat-${expr}`, 120, 66, dpr, (ctx) => {
      ctx.save();
      ctx.translate(60, 44);

      // Cute Otter Captain sitting in boat
      ctx.save();
      ctx.translate(-4, -18);

      // Sailor straw hat + Zhiya green sprout
      ctx.fillStyle = "#fcd34d";
      ctx.beginPath();
      ctx.ellipse(0, -9, 18.5, 4.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 1;
      ctx.stroke();

      const hatCrown = new Path2D("M-11 -9 C-11 -20.5, 11 -20.5, 11 -9 Z");
      ctx.fillStyle = "#fbbf24";
      ctx.fill(hatCrown);
      // Hat ribbon
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-10.8, -9.8);
      ctx.lineTo(10.8, -9.8);
      ctx.stroke();

      // Zhiya signature green sprout on hat top
      const sprout = new Path2D(
        "M0 -18 Q-5.5 -26.5 1.2 -25.5 Q3.2 -22 0 -18 Q5.5 -25.5 8.5 -22 Q6.2 -18 0 -18 Z",
      );
      ctx.fillStyle = "#22c55e";
      ctx.fill(sprout);
      ctx.strokeStyle = "#15803d";
      ctx.lineWidth = 0.8;
      ctx.stroke(sprout);

      // Otter ears & head
      ctx.fillStyle = "#78350f";
      ctx.beginPath();
      ctx.arc(-11.2, -3, 4.1, 0, Math.PI * 2);
      ctx.arc(11.2, -3, 4.1, 0, Math.PI * 2);
      ctx.fill();

      const headGrad = ctx.createRadialGradient(-2, -2, 2, 0, 2, 14);
      headGrad.addColorStop(0, "#b45309");
      headGrad.addColorStop(1, "#78350f");
      ctx.fillStyle = headGrad;
      ctx.beginPath();
      ctx.ellipse(0, 2, 13.8, 11.6, 0, 0, Math.PI * 2);
      ctx.fill();

      // Cream muzzle
      ctx.fillStyle = "#fef3c7";
      ctx.beginPath();
      ctx.ellipse(0, 5.2, 8.6, 6.1, 0, 0, Math.PI * 2);
      ctx.fill();

      // Otter eyes & expression
      if (expr === "caught") {
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 2.1;
        ctx.lineCap = "round";
        ctx.stroke(new Path2D("M-7.2 0 Q-4.6 -3.8 -2 0"));
        ctx.stroke(new Path2D("M2 0 Q4.6 -3.8 7.2 0"));
      } else if (expr === "wrong") {
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(-5, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(5, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.arc(-5, 0, 1, 0, Math.PI * 2);
        ctx.arc(5, 0, 1, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.arc(-5, 0, 2.2, 0, Math.PI * 2);
        ctx.arc(5, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(-4.3, -0.7, 0.75, 0, Math.PI * 2);
        ctx.arc(5.7, -0.7, 0.75, 0, Math.PI * 2);
        ctx.fill();
      }

      // Cute nose, whiskers & rosy cheeks
      ctx.fillStyle = "#451a03";
      ctx.beginPath();
      ctx.ellipse(0, 3.5, 2.4, 1.65, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = "#fda4af";
      ctx.beginPath();
      ctx.arc(-8.6, 4.1, 2.4, 0, Math.PI * 2);
      ctx.arc(8.6, 4.1, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Little otter paws resting on gunwale
      ctx.fillStyle = "#78350f";
      ctx.beginPath();
      ctx.ellipse(-9, 13.5, 3.4, 2.3, 0, 0, Math.PI * 2);
      ctx.ellipse(11, 12.5, 3.4, 2.3, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Wooden Boat Hull with plank shading
      const hull = new Path2D("M-47 -2 H47 L37 14.5 Q0 19 -37 14.5 Z");
      const hullGrad = ctx.createLinearGradient(0, -2, 0, 18);
      hullGrad.addColorStop(0, "#d97736");
      hullGrad.addColorStop(0.55, "#b85d28");
      hullGrad.addColorStop(1, "#853a14");
      ctx.fillStyle = hullGrad;
      ctx.fill(hull);
      ctx.strokeStyle = "#7c2d12";
      ctx.lineWidth = 1.6;
      ctx.stroke(hull);

      // Plank seam line
      ctx.strokeStyle = "rgba(124, 45, 18, 0.45)";
      ctx.lineWidth = 1;
      ctx.stroke(new Path2D("M-41 6 Q0 9 41 6"));

      // Golden top gunwale trim
      ctx.strokeStyle = "#fde68a";
      ctx.lineWidth = 3.1;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-45, -2);
      ctx.lineTo(45, -2);
      ctx.stroke();

      // Classic red-white lifebuoy mounted on hull
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(23, 6.2, 5.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 3;
      ctx.setLineDash([4.1, 4.2]);
      ctx.beginPath();
      ctx.arc(23, 6.2, 5.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    });
  }

  // Red-white bobber float texture (16x22)
  makeCanvas(textures, "adv-bobber", 16, 22, dpr, (ctx) => {
    ctx.translate(8, 11);
    // Top antenna tip
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -9.5);
    ctx.lineTo(0, -6.5);
    ctx.stroke();

    // Capsule body (bottom white, top red)
    const body = new Path2D(
      "M-4.8 -3 A4.8 4.8 0 0 1 4.8 -3 V3.2 A4.8 4.8 0 0 1 -4.8 3.2 Z",
    );
    ctx.fillStyle = "#ffffff";
    ctx.fill(body);

    ctx.save();
    ctx.clip(body);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(-6, -9, 12, 9);
    ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
    ctx.fillRect(-3.2, -7.5, 1.8, 14);
    ctx.restore();

    ctx.strokeStyle = "#0c4a6e";
    ctx.lineWidth = 1;
    ctx.stroke(body);
  });
}

function registerPlanetAndSpaceTextures(
  textures: Phaser.Textures.TextureManager,
  dpr: number,
): void {
  for (let v = 0; v < PLANET_WORLDS.length; v++) {
    const w = PLANET_WORLDS[v];

    // Planet sphere core (112x86, center at 56, 44, radius 26)
    makeCanvas(textures, `adv-planet-core-${v}`, 112, 86, dpr, (ctx) => {
      // Soft atmospheric outer glow
      const halo = ctx.createRadialGradient(56, 44, 23, 56, 44, 33);
      halo.addColorStop(0, w.a);
      halo.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(56, 44, 33, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Main 3D planet sphere radial gradient
      const sphere = new Path2D();
      sphere.arc(56, 44, 26, 0, Math.PI * 2);
      const rg = ctx.createRadialGradient(46, 33, 3, 56, 44, 28);
      rg.addColorStop(0, w.a);
      rg.addColorStop(0.7, w.b);
      rg.addColorStop(1, w.deep);
      ctx.fillStyle = rg;
      ctx.fill(sphere);

      // Clipped bands / continents / craters & specular highlight
      ctx.save();
      ctx.clip(sphere);

      if (v % 2 === 0) {
        ctx.strokeStyle = w.band;
        ctx.lineCap = "round";
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 5.2;
        ctx.stroke(new Path2D("M24 36 Q56 28 88 38"));
        ctx.globalAlpha = 0.36;
        ctx.lineWidth = 3.6;
        ctx.stroke(new Path2D("M24 51 Q56 44 88 53"));
        ctx.globalAlpha = 0.22;
        ctx.lineWidth = 2.4;
        ctx.stroke(new Path2D("M26 26 Q56 20 86 28"));
      } else {
        ctx.fillStyle = w.band;
        ctx.globalAlpha = 0.54;
        ctx.beginPath();
        ctx.ellipse(46, 36, 13, 6, -0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.46;
        ctx.beginPath();
        ctx.ellipse(68, 51, 14, 7, 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = "#0f172a";
        ctx.beginPath();
        ctx.arc(42, 54, 4.2, 0, Math.PI * 2);
        ctx.arc(67, 32, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crescent shadow on lower-right terminator
      const shadow = ctx.createRadialGradient(47, 35, 18, 62, 50, 30);
      shadow.addColorStop(0, "rgba(15, 23, 42, 0)");
      shadow.addColorStop(1, "rgba(2, 6, 23, 0.34)");
      ctx.globalAlpha = 1;
      ctx.fillStyle = shadow;
      ctx.fillRect(28, 16, 58, 58);

      // Glossy top-left specular highlight
      ctx.save();
      ctx.translate(45, 29);
      ctx.rotate((-22 * Math.PI) / 180);
      ctx.globalAlpha = 0.32;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.restore();

      // Subtle atmospheric rim light
      ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
      ctx.lineWidth = 1.1;
      ctx.stroke(sphere);
    });

    if (w.hasRing) {
      makeCanvas(textures, `adv-planet-ring-back-${v}`, 112, 86, dpr, (ctx) => {
        ctx.save();
        ctx.strokeStyle = w.ring;
        ctx.globalAlpha = 0.56;
        ctx.lineCap = "round";
        ctx.lineWidth = 5.2;
        ctx.stroke(new Path2D("M14 49 A44 13 -14 0 1 98 39"));
        ctx.restore();
      });

      makeCanvas(
        textures,
        `adv-planet-ring-front-${v}`,
        112,
        86,
        dpr,
        (ctx) => {
          ctx.save();
          ctx.strokeStyle = w.ring;
          ctx.globalAlpha = 0.9;
          ctx.lineCap = "round";
          ctx.lineWidth = 5.4;
          ctx.stroke(new Path2D("M98 39 A44 13 -14 0 1 14 49"));
          ctx.strokeStyle = "#ffffff";
          ctx.globalAlpha = 0.38;
          ctx.lineWidth = 1.6;
          ctx.stroke(new Path2D("M95 40.5 A42 12 -14 0 1 17 48.5"));
          ctx.restore();
        },
      );
    } else {
      makeCanvas(textures, `adv-planet-moon-${v}`, 18, 18, dpr, (ctx) => {
        const mg = ctx.createRadialGradient(7, 6.5, 1, 9, 9, 6.5);
        mg.addColorStop(0, "#ffffff");
        mg.addColorStop(0.45, w.ring);
        mg.addColorStop(1, w.b);
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(9, 9, 5.5, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  // Celebratory Zhiya golden-emerald sprout flag planted on conquered planet (34x34, pole base at 8, 30)
  makeCanvas(textures, "adv-sprout-flag", 34, 34, dpr, (ctx) => {
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(8, 30);
    ctx.lineTo(14, 7);
    ctx.stroke();

    const pennant = new Path2D("M14 7 L31 12.5 L12.2 18.5 Z");
    ctx.fillStyle = "#10b981";
    ctx.fill(pennant);
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 1.2;
    ctx.stroke(pennant);

    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(14.5, 6.2, 2.1, 0, Math.PI * 2);
    ctx.fill();
  });

  // Explorer Rocket with cute Astronaut Sprout inside porthole cockpit (68x96, center 34, 46)
  const rocketExprs: RocketExpr[] = ["normal", "bounced"];
  for (const expr of rocketExprs) {
    makeCanvas(textures, `adv-rocket-${expr}`, 68, 96, dpr, (ctx) => {
      // Left & right aerodynamic fins
      const leftFin = new Path2D("M20 50 L8 65 L22 63 Z");
      const rightFin = new Path2D("M48 50 L60 65 L46 63 Z");
      ctx.fillStyle = "#fb7185";
      ctx.strokeStyle = "#be123c";
      ctx.lineWidth = 1.25;
      ctx.fill(leftFin);
      ctx.stroke(leftFin);
      ctx.fill(rightFin);
      ctx.stroke(rightFin);

      // Engine nozzle
      const nozzle = new Path2D("M25 63 H43 L40 69.5 H28 Z");
      ctx.fillStyle = "#475569";
      ctx.fill(nozzle);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1;
      ctx.stroke(nozzle);

      // Main rocket fuselage with cylindrical metallic sheen
      const body = new Path2D(
        "M34 8 C46 20, 49 42, 46 63 H22 C19 42, 22 20, 34 8 Z",
      );
      const fg = ctx.createLinearGradient(20, 36, 48, 36);
      fg.addColorStop(0, "#e2e8f0");
      fg.addColorStop(0.35, "#ffffff");
      fg.addColorStop(0.75, "#f8fafc");
      fg.addColorStop(1, "#cbd5e1");
      ctx.fillStyle = fg;
      ctx.fill(body);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1.5;
      ctx.stroke(body);

      // Coral nosecone
      const nose = new Path2D(
        "M34 8 C40 14, 43 21, 44 26 H24 C25 21, 28 14, 34 8 Z",
      );
      const ng = ctx.createLinearGradient(25, 16, 43, 22);
      ng.addColorStop(0, "#fb7185");
      ng.addColorStop(0.55, "#f43f5e");
      ng.addColorStop(1, "#e11d48");
      ctx.fillStyle = ng;
      ctx.fill(nose);

      // Porthole cockpit with cute Astronaut Sprout inside
      ctx.fillStyle = "#0ea5e9";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(34, 41, 10.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Inner cockpit depth & Astronaut Sprout face
      ctx.fillStyle = "#86efac";
      ctx.beginPath();
      ctx.arc(34, 43, 6.3, 0, Math.PI * 2);
      ctx.fill();

      // Zhiya sprout leaf inside helmet
      ctx.fillStyle = "#16a34a";
      ctx.fill(new Path2D("M34 37 Q31 32.8 35.2 32.8 Q37.2 35 34 37 Z"));

      // Astronaut eyes & mouth
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(31.8, 42.5, 1.15, 0, Math.PI * 2);
      ctx.arc(36.2, 42.5, 1.15, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 1.35;
      ctx.lineCap = "round";
      ctx.stroke(
        new Path2D(
          expr === "bounced"
            ? "M32 46.2 Q34 44.4 36 46.2"
            : "M31.8 45.2 Q34 47.3 36.2 45.2",
        ),
      );

      // Porthole glass highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
      ctx.beginPath();
      ctx.ellipse(30.2, 36.4, 3.2, 1.6, -0.55, 0, Math.PI * 2);
      ctx.fill();

      // Center stabilizer fin
      ctx.fillStyle = "#fb7185";
      ctx.beginPath();
      ctx.roundRect(32, 54, 4, 10, 2);
      ctx.fill();
    });
  }
}

export function ensureAdventureTextures(
  scene: Phaser.Scene,
  dpr: number,
): void {
  const textures = scene.textures;
  const markerKey = `adv-tex-ready-${dpr}`;
  if (textures.exists(markerKey)) return;

  registerParticleTextures(textures, dpr);
  registerFishTextures(textures, dpr);
  registerOtterBoatTextures(textures, dpr);
  registerPlanetAndSpaceTextures(textures, dpr);

  makeCanvas(textures, markerKey, 2, 2, 1, (ctx) => {
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillRect(0, 0, 2, 2);
  });
}
