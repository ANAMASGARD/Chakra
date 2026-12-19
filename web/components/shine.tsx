"use client";

import Link from "next/link";
import type { ComponentProps, PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import styles from "./shine.module.css";

type ShineLinkProps = {
  href: string;
  children: string;
  variant?: "dark" | "light";
};

function followPointer(event: PointerEvent<HTMLElement>) {
  if (event.pointerType === "touch") return;
  const link = event.currentTarget;
  const { left, width } = link.getBoundingClientRect();
  const progress = (event.clientX - left) / width;
  // The gradient is twice the link width, as in NPS Mitra's BlurButton.
  link.style.setProperty("--shine-shift", `${progress * 25 - 50}%`);
}

const shineEvents = {
  onPointerMove: followPointer,
  onPointerLeave: (event: PointerEvent<HTMLElement>) => {
    event.currentTarget.style.removeProperty("--shine-shift");
  },
};

type ShineButtonProps = Pick<
  ComponentProps<typeof Button>,
  "onClick" | "children" | "type" | "disabled"
>;

export function ShineButton(props: ShineButtonProps) {
  return <Button {...props} className={styles.link} {...shineEvents} />;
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
      {...shineEvents}
    >
      {children}
    </Link>
  );
}
