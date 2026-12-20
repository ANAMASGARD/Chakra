import {
  ArrowRight,
  AudioLines,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";

const flows = [
  {
    title: "Who can join",
    icon: ShieldCheck,
    steps: [
      "Invite + email code",
      "FastAPI consent check",
      "One private LiveKit room",
    ],
    description:
      "The browser checks devices before the clock starts. FastAPI binds an attempt to one verified candidate, freezes the rubric and issues a short-lived room grant. Clerk verifies the recruiter separately.",
  },
  {
    title: "The conversation",
    icon: AudioLines,
    steps: [
      "Microphone · WebRTC",
      "Gnani Prisma → OpenAI",
      "Gnani Timbre → browser",
    ],
    description:
      "The interviewer receives audio only. Authorized résumé, LinkedIn PDF and GitHub passages help shape follow-ups. General interviews skip retrieval. With separate consent, LiveKit captures a screen with a camera inset and both voices to private R2 storage.",
  },
  {
    title: "Recovery",
    icon: RefreshCw,
    steps: [
      "Connection lost",
      "Validate attempt + lease",
      "Restore turn and deadline",
    ],
    description:
      "Each completed turn and topic are saved together in Neon. A replacement worker takes over only when the previous lease expires. Sharing loss pauses capture until the candidate shares again. Pausing a role blocks new starts while ongoing interviews continue.",
  },
  {
    title: "Evidence and review",
    icon: FileCheck2,
    steps: [
      "Final candidate turns",
      "Check exact quotes",
      "Recruiter decision",
    ],
    description:
      "A score must cite the candidate’s actual words. The reviewer can inspect the transcript, play the corresponding recording or delete it. Missing evidence is marked insufficient. Appearance and device events never determine scores.",
  },
];
export default function Architecture() {
  return (
    <main className="min-h-dvh bg-linear-to-b from-orange-200 via-indigo-50 to-white text-slate-900">
      <div className="mx-auto max-w-5xl px-5 py-10 sm:py-16">
        <Link href="/" className="text-3xl font-bold tracking-[-.075em]">
          chakra
        </Link>
        <h1 className="mt-16 mb-5 text-5xl font-medium tracking-tight text-balance sm:text-6xl">
          Inside a voice interview
        </h1>
        <p className="mb-12 max-w-xl text-lg text-slate-700">
          How one verified conversation becomes evidence a recruiter can check.
        </p>
        <div className="grid gap-5">
          {flows.map(({ icon: Icon, title, steps, description }) => (
            <section
              key={title}
              className="grid gap-5 rounded-3xl border border-white bg-white/85 p-6 shadow-sm sm:p-8"
            >
              <h2 className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
                <Icon className="text-blue-600" />
                {title}
              </h2>
              <ol className="flex flex-col gap-2 sm:flex-row">
                {steps.map((step, i) => (
                  <li
                    key={step}
                    className="flex flex-1 flex-col items-center gap-2 sm:flex-row"
                  >
                    {i > 0 && (
                      <ArrowRight
                        className="shrink-0 rotate-90 text-blue-500 sm:rotate-0"
                        aria-hidden
                      />
                    )}
                    <span className="w-full rounded-xl bg-blue-50 p-4 text-center text-sm font-semibold text-blue-900">
                      {step}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="max-w-3xl leading-7 text-slate-600">
                {description}
              </p>
            </section>
          ))}
        </div>
        <section className="my-10 grid gap-4 rounded-3xl bg-slate-950 p-8 text-slate-100">
          <p className="text-sm font-semibold tracking-wider text-blue-300">
            CAPACITY PROJECTION
          </p>
          <h2 className="text-3xl font-medium tracking-tight">
            A path to 10,000 simultaneous interviews
          </h2>
          <p>
            This target has not been load tested. At a steady 30 minutes per
            call, it implies about 5.6 starts per second, 10,000 recognition
            streams and up to 10,000 simultaneous recordings.
          </p>
          <p>
            Before increasing traffic, measure worker memory and latency by
            region. Reserve reconnect capacity, enforce provider quotas at
            admission, pool database connections and limit job concurrency.
            Monitor queue age and cost per interview as load grows.
          </p>
          <p>
            Start with simulated calls at 1, 10, 100 and 1,000 sessions. Compare
            p50 and p95 response estimates, completion, interruptions and
            recovery before each increase. Report live results separately.
          </p>
        </section>
      </div>
    </main>
  );
}
