"use client";

import Link from "next/link";
import type { PointerEvent } from "react";
import styles from "./shine-link.module.css";

type ShineLinkProps = {
  href: string;
  children: string;
  variant?: "dark" | "light";
};

function followPointer(event: PointerEvent<HTMLAnchorElement>) {
  if (event.pointerType === "touch") return;
  const link = event.currentTarget;
  const { left, width } = link.getBoundingClientRect();
  const progress = (event.clientX - left) / width;
  // The gradient is twice the link width, as in NPS Mitra's BlurButton.
  link.style.setProperty("--shine-shift", `${progress * 25 - 50}%`);
}

export function ShineLink({
  href,
  children,
  variant = "dark",
}: ShineLinkProps) {
  return (
    <Link
      href={href}
      className={styles.link}
      data-variant={variant}
      onPointerMove={followPointer}
      onPointerLeave={(event) =>
        event.currentTarget.style.removeProperty("--shine-shift")
      }
    >
      {children}
    </Link>
  );
}
