import { Show, UserButton } from "@clerk/nextjs";
import Image from "next/image";
import { Suspense } from "react";
import { ShineLink } from "@/components/shine";
import styles from "./landing.module.css";
import { MobileMenu } from "./mobile-menu";

const links = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#scorecards", label: "Scorecards" },
  { href: "#candidates", label: "Candidates" },
  { href: "#faq", label: "FAQs" },
  { href: "/architecture", label: "Architecture" },
];

function GuestLinks() {
  return (
    <>
      <ShineLink href="/sign-in" variant="light">
        Sign in
      </ShineLink>
      <ShineLink href="/sign-up">Sign up</ShineLink>
    </>
  );
}

export function LandingHeader() {
  return (
    <header className={styles.navbar}>
      <MobileMenu links={links} />
      <a href="#top" className="justify-self-start" aria-label="Chakra home">
        <Image
          src="/landing/chakra.svg"
          alt="Chakra"
          width={122}
          height={30}
          loading="eager"
          className="h-auto w-[min(24vw,6.9em)]"
        />
      </a>
      <nav aria-label="Main navigation" className="hidden gap-[2.15em] lg:flex">
        {links.map(({ href, label }) => (
          <a className="py-3" key={href} href={href}>
            {label}
          </a>
        ))}
      </nav>
      <div className={styles.account}>
        <Suspense>
          <Show when="signed-in" fallback={<GuestLinks />}>
            <UserButton appearance={{ elements: { avatarBox: "size-10" } }} />
          </Show>
        </Suspense>
      </div>
    </header>
  );
}
