"use client";

import Image from "next/image";
import { type PointerEvent, useEffect, useRef } from "react";
import styles from "./technology-strip.module.css";

// Wordmarks from Gnani, LiveKit and SVGL (https://svgl.app).
const technologies = [
  { name: "LiveKit", file: "livekit", width: 138, height: 32 },
  { name: "Gnani", file: "gnani", width: 119, height: 51 },
  { name: "OpenAI", file: "openai", width: 150, height: 40 },
  { name: "Neon", file: "neon", width: 136, height: 39 },
  { name: "Clerk", file: "clerk", width: 128, height: 37 },
  { name: "Next.js", file: "nextjs", width: 146, height: 30 },
];

function Wordmarks({ duplicate = false }: { duplicate?: boolean }) {
  return (
    <ul aria-hidden={duplicate}>
      {technologies.map(({ name, file, width, height }) => (
        <li key={file}>
          <Image
            src={`/landing/${file}.svg`}
            alt={name}
            width={width}
            height={height}
            loading="eager"
          />
        </li>
      ))}
    </ul>
  );
}

export function TechnologyStrip() {
  const frame = useRef(0);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function easeSpeed(event: PointerEvent<HTMLDivElement>, target: number) {
    if (event.pointerType === "touch") return;
    const [animation] = event.currentTarget.getAnimations();
    if (!animation) return;

    // Adjust the running animation so the logos keep their position mid-loop.
    cancelAnimationFrame(frame.current);
    const initial = animation.playbackRate;
    const start = performance.now();

    function step(now: number) {
      const progress = Math.min(1, Math.max(0, now - start) / 180);
      const eased = progress * (2 - progress);
      animation.updatePlaybackRate(initial + (target - initial) * eased);
      if (progress < 1) frame.current = requestAnimationFrame(step);
    }

    frame.current = requestAnimationFrame(step);
  }

  return (
    <section aria-labelledby="technologies" className={styles.strip}>
      <h2 id="technologies">The technology behind Chakra</h2>
      <div className={styles.viewport}>
        <div
          className={styles.track}
          onPointerEnter={(event) => easeSpeed(event, 0.5)}
          onPointerLeave={(event) => easeSpeed(event, 1)}
        >
          <Wordmarks />
          <Wordmarks duplicate />
        </div>
      </div>
    </section>
  );
}
