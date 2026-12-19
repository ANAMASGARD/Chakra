import { Show } from "@clerk/nextjs";
import { DM_Sans, Marcellus } from "next/font/google";
import Image from "next/image";
import { Suspense } from "react";
import { DASHBOARD_PATH } from "@/lib/routes";
import { LandingHeader } from "./_landing/header";
import styles from "./_landing/landing.module.css";
import { Overview } from "./_landing/overview";
import { ShineLink } from "./_landing/shine-link";
import { TechnologyStrip } from "./_landing/technology-strip";

const sans = DM_Sans({ subsets: ["latin"] });
const display = Marcellus({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
});

export const metadata = { title: "Chakra | AI voice interviews" };

function Hero() {
  return (
    <section aria-labelledby="headline" className={styles.hero}>
      <Image
        alt=""
        src="/landing/motif.svg"
        width={228}
        height={35}
        loading="eager"
        className={styles.motif}
      />
      <p className={styles.tagline}>For technical hiring teams</p>
      <h1 id="headline" className="text-balance">
        Your AI interviewer
      </h1>
      <p className={styles.intro}>
        Chakra conducts first-round voice interviews using your rubric.{" "}
        <span className="sm:block">See the answers behind every score.</span>
      </p>
      <div className={styles.heroAction}>
        <Suspense>
          <Show
            when="signed-in"
            fallback={<ShineLink href="/sign-up">Try Chakra</ShineLink>}
          >
            <ShineLink href={DASHBOARD_PATH}>Go to Dashboard</ShineLink>
          </Show>
        </Suspense>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <div
      id="top"
      className={`${styles.landing} ${sans.className} ${display.variable}`}
    >
      <LandingHeader />
      <main>
        <Hero />
        <TechnologyStrip />
        <Overview />
      </main>
      <footer className="mx-auto flex max-w-6xl items-center justify-between gap-6 border-t px-6 py-10 text-base">
        <span>© Chakra</span>
        <a href="#top">Back to top</a>
      </footer>
    </div>
  );
}
