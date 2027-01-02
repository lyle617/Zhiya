import { useEffect, useRef, useState } from "react";
import type Phaser from "phaser";
import { Stage } from "./Stage";

type Props = {
  mode: "dino_bridge" | "lego_tower";
  total: number;
  value: number;
  wrong: boolean;
};

export function Playfield(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef(props);
  state.current = props;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const element = host.current!;
    let game: Phaser.Game | undefined;
    let closed = false;
    let observer: ResizeObserver | undefined;
    import("phaser")
      .then(({ default: P }) => {
        if (closed) return;
        const still = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches;
        class Crossing extends P.Scene {
          last = state.current.value;
          wrong = false;
          actor?: Phaser.GameObjects.Image;
          preload() {
            if (state.current.mode === "dino_bridge") {
              this.load.image("jungle", "/islands/jungle.webp");
              this.load.image("runner", "/islands/runner.webp");
            }
          }
          create() {
            if (closed) return;
            this.paint();
            this.scale.on("resize", () => this.paint());
            setReady(true);
          }
          landing(position: number) {
            return (
              this.scale.width *
              (0.095 + (0.81 * position) / state.current.total)
            );
          }
          paint() {
            this.tweens.killAll();
            this.children.removeAll(true);
            const { width: w, height: h } = this.scale;
            const { value, total, mode } = state.current;
            this.last = value;
            if (mode === "lego_tower") {
              for (let i = 0; i < value; i++) this.brick(i, false);
              return;
            }
            const width = Math.max(w, h * 1.5);
            this.add
              .image(w / 2, h / 2, "jungle")
              .setDisplaySize(width, width / 1.5);
            for (let i = 0; i <= total; i++) {
              const x = this.landing(i);
              const size = Math.min(114, (w * 0.63) / total);
              this.add.ellipse(x, h * 0.81, size * 1.35, 19, 0xb6ffff, 0.64);
              this.add.ellipse(x, h * 0.78, size * 1.07, 25, 0x30546a);
              this.add.ellipse(x, h * 0.75, size, 24, 0x8fb3a7);
              this.add.ellipse(x, h * 0.73, size - 2, 17, 0x9bd255);
              this.add.ellipse(x - 4, h * 0.724, size * 0.75, 10, 0xd3ef82);
            }
            for (let i = 0; i < 12; i++) {
              const glint = this.add.ellipse(
                (w * (i + 0.3)) / 12,
                h * (0.64 + ((i * 7) % 11) * 0.033),
                14 + i,
                2,
                0xecffff,
                0.65,
              );
              if (!still)
                this.tweens.add({
                  targets: glint,
                  alpha: 0.1,
                  scaleX: 0.36,
                  yoyo: true,
                  repeat: -1,
                  duration: 600 + i * 71,
                });
            }
            const goal = this.landing(total);
            this.add
              .rectangle(goal, h * 0.73, 4, 62, 0x894931)
              .setOrigin(0.5, 1);
            this.add.triangle(
              goal - 16,
              h * 0.73 - 53,
              0,
              12,
              30,
              0,
              30,
              24,
              0xff6b48,
            );
            const size = Math.min(w * 0.175, h * 0.42);
            this.actor = this.add
              .image(this.landing(value), h * 0.755, "runner")
              .setOrigin(0.5, 1)
              .setDisplaySize(size, size * 0.94);
            if (!still) this.breathe();
          }
          breathe() {
            const actor = this.actor!;
            this.tweens.add({
              targets: actor,
              scaleY: actor.scaleY * 1.045,
              duration: 720,
              yoyo: true,
              repeat: -1,
              ease: "Sine.InOut",
            });
          }
          spray(x: number, y: number, colors: number[]) {
            if (still) return;
            for (let i = 0; i < 16; i++) {
              const bead = this.add.circle(
                x,
                y,
                2 + (i % 4),
                colors[i % colors.length],
              );
              this.tweens.add({
                targets: bead,
                x: x + Math.cos(i * 2.4) * (22 + i * 3),
                y: y - 15 - Math.abs(Math.sin(i)) * 42,
                scale: 0,
                alpha: 0,
                duration: 320 + i * 10,
                ease: "Quad.Out",
                onComplete: () => bead.destroy(),
              });
            }
          }
          jump() {
            const actor = this.actor!;
            const x = this.landing(this.last),
              y = this.scale.height * 0.755;
            this.tweens.killTweensOf(actor);
            if (still) {
              actor.x = x;
              return;
            }
            const scale = actor.scaleX;
            this.tweens.chain({
              targets: actor,
              tweens: [
                { scaleY: scale * 0.78, scaleX: scale * 1.08, duration: 85 },
                {
                  x: (actor.x + x) / 2,
                  y: y - this.scale.height * 0.34,
                  angle: -11,
                  scaleX: scale,
                  scaleY: scale * 1.08,
                  duration: 190,
                  ease: "Sine.Out",
                },
                {
                  x,
                  y,
                  angle: 0,
                  scaleY: scale * 0.9,
                  duration: 200,
                  ease: "Quad.In",
                  onComplete: () =>
                    this.spray(x, y, [0xaffeff, 0xffffff, 0x6ee4fa]),
                },
                { scaleY: scale, duration: 150, ease: "Back.Out" },
              ],
              onComplete: () => this.breathe(),
            });
          }
          brick(index: number, drop: boolean) {
            const { width: w, height: h } = this.scale;
            const height = Math.min(36, (h - 64) / state.current.total);
            const width = Math.min(w * 0.46, 188) - index * 7;
            const color = [0xff8067, 0x47bcaa, 0xffce50, 0x589bef][index % 4];
            const y = h - 32 - height * (index + 0.5),
              x = w / 2;
            const block = this.add.container(x, drop ? -24 : y);
            for (let n = 0; n < 4; n++) {
              block.add(
                this.add.rectangle(
                  ((n - 1.5) * width) / 4,
                  -height / 2,
                  width / 7,
                  12,
                  color,
                ),
              );
            }
            block.add(this.add.rectangle(0, 0, width, height, color));
            block.add(
              this.add.rectangle(0, height / 2 - 3, width, 6, 0x213645, 0.2),
            );
            block.add(
              this.add.rectangle(0, 2 - height / 2, width, 4, 0xffffff, 0.45),
            );
            if (drop)
              this.tweens.add({
                targets: block,
                y,
                duration: 570,
                ease: "Bounce.Out",
                onComplete: () =>
                  this.spray(x, y - height * 0.5, [color, 0xfffbcb]),
              });
          }
          update() {
            const { value, wrong, mode } = state.current;
            if (value !== this.last) {
              this.last = value;
              if (mode === "dino_bridge") this.jump();
              else this.brick(value - 1, !still);
            }
            if (wrong && !this.wrong && !still)
              this.cameras.main.shake(160, 0.007);
            this.wrong = wrong;
          }
        }
        game = new P.Game({
          type: P.CANVAS,
          parent: element,
          transparent: true,
          width: element.clientWidth,
          height: element.clientHeight,
          scene: Crossing,
          banner: false,
          autoFocus: false,
          audio: { noAudio: true },
          input: false,
          fps: { target: 45 },
        });
        observer = new ResizeObserver(() => {
          if (game?.isBooted && element.clientWidth && element.clientHeight)
            game.scale.resize(element.clientWidth, element.clientHeight);
        });
        observer.observe(element);
      })
      .catch(() => {
        if (!closed) setReady(false);
      });
    return () => {
      closed = true;
      observer?.disconnect();
      game?.destroy(true);
    };
  }, []);
  return (
    <div className={"phaser-field " + props.mode}>
      {(!ready || props.mode === "lego_tower") && (
        <Stage {...props} value={ready ? 0 : props.value} />
      )}
      <div
        className="field-canvas"
        ref={host}
        role="progressbar"
        aria-label="闯关进度"
        aria-valuemin={0}
        aria-valuemax={props.total}
        aria-valuenow={props.value}
      />
    </div>
  );
}
