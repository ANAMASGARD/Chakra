"use client";

import { Menu } from "lucide-react";
import { useRef } from "react";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

type MobileMenuProps = {
  links: { href: string; label: string }[];
};

export function MobileMenu({ links }: MobileMenuProps) {
  const destination = useRef<HTMLElement | null>(null);

  return (
    <Sheet>
      <SheetTrigger
        className="grid size-11 shrink-0 place-items-center rounded-full bg-white/70 lg:hidden"
        aria-label="Open menu"
        onClick={() => {
          destination.current = null;
        }}
      >
        <Menu aria-hidden="true" />
      </SheetTrigger>
      <SheetContent
        side="top"
        className="max-h-dvh gap-5 overflow-y-auto rounded-b-3xl p-6 motion-reduce:transition-none"
        finalFocus={() => destination.current ?? true}
      >
        <SheetTitle>Chakra</SheetTitle>
        <nav aria-label="Mobile navigation" className="grid">
          {links.map(({ href, label }) => (
            <SheetClose
              key={href}
              nativeButton={false}
              render={<a href={href}>{label}</a>}
              className="border-t py-3 text-lg focus-visible:outline-2 focus-visible:outline-indigo-800"
              onClick={() => {
                destination.current = href.startsWith("#")
                  ? document.querySelector(href)
                  : null;
              }}
            />
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
