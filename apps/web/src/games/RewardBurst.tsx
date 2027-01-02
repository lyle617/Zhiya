import { useEffect, useRef } from "react";
import type Phaser from "phaser";
import type { Feedback } from "./MatchPairs";

// Keep the labels as accessible buttons. Sample their centers after layout so
// the sparkles follow both ends of a match even on narrow screens.
export function RewardBurst({ feedback }: { feedback?: Feedback }) {
  const host = useRef<HTMLDivElement>(null);
  const answer = useRef(feedback);
  answer.current = feedback;
  useEffect(() => {
    const root = host.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let game: Phaser.Game | undefined;
    let closed = false;
    let observer: ResizeObserver | undefined;
    import("phaser")
      .then(({ default: P }) => {
        if (closed) return;
        class Sparkles extends P.Scene {
          previous?: Feedback;
          update() {
            const hit = answer.current;
            if (this.previous === hit) return;
            this.previous = hit;
            if (!hit?.correct || reduced.matches) return;
            const stage = root.getBoundingClientRect();
            const buttons = root.parentElement!.querySelectorAll(
              ".paired, .bubbles .right",
            );
            for (const button of buttons) {
              const box = button.getBoundingClientRect();
              const x = box.x - stage.x + box.width / 2;
              const y = box.y - stage.y + box.height / 2;
              for (let i = 0; i < 14; i++) {
                const angle = (i * Math.PI) / 7;
                const distance =
                  Math.min(100, box.width * 0.52) * (i % 2 ? 0.88 : 1.22);
                const star = this.add.star(
                  x,
                  y,
                  5,
                  3,
                  7,
                  i % 2 ? 0xffca32 : 0xfff9cf,
                );
                this.tweens.add({
                  targets: star,
                  x: x + distance * Math.cos(angle),
                  y: y + distance * Math.sin(angle),
                  angle: 144,
                  scale: 0,
                  duration: 490 + i * 8,
                  ease: "Cubic.Out",
                  onComplete: () => star.destroy(),
                });
              }
            }
          }
        }
        game = new P.Game({
          type: P.CANVAS,
          parent: root,
          transparent: true,
          scene: Sparkles,
          width: root.clientWidth,
          height: root.clientHeight,
          input: false,
          banner: false,
          autoFocus: false,
          audio: { noAudio: true },
          fps: { target: 30 },
        });
        observer = new ResizeObserver(() => {
          if (game?.isBooted && root.clientWidth && root.clientHeight)
            game.scale.resize(root.clientWidth, root.clientHeight);
        });
        observer.observe(root);
      })
      .catch(() => {
        /* DOM feedback is available when the renderer is offline. */
      });
    return () => {
      closed = true;
      observer?.disconnect();
      game?.destroy(true);
    };
  }, []);
  return <div className="field-canvas reward-burst" aria-hidden ref={host} />;
}
