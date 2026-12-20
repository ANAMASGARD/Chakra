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
    steps: ["Confirm saved turns", "Check exact quotes", "Recruiter decision"],
    description:
      "At cutoff, the browser releases its devices and FastAPI requests a recording stop. The worker has up to 15 seconds to confirm saved turns. An unconfirmed transcript goes to manual review without a score. FastAPI matches candidate quotes to completed turns. A second model pass sees the excerpts and rubric without the proposed grade. Missing evidence or disagreement leaves the skill unscored. Reviewers can jump to the answer in the private recording, download it or delete it.",
  },
  {
    title: "Responsiveness",
    icon: AudioLines,
    steps: [
      "Worker timings",
      "Browser playback estimate",
      "p50 and p95 in Analytics",
    ],
    description:
      "The worker reports turn detection, transcription, model and speech synthesis times. The browser estimates when a reply becomes audible from audio levels. FastAPI saves these measurements separately from grades. OpenTelemetry links worker and API traces in Grafana Cloud. The exported metrics cover latency, interruptions, reconnects and failures. Transcripts and candidate details stay out of telemetry.",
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
            With 30-minute interviews, steady traffic would mean about 5.6 new
            sessions each second. Ten thousand ongoing sessions would require
            10,000 transcription streams and up to 10,000 recording jobs.
          </p>
          <ol className="grid gap-3 sm:grid-cols-3">
            {[
              [
                "Admit by region",
                "Check speech, model and recording quotas. Reserve space for reconnecting candidates.",
              ],
              [
                "Scale live rooms",
                "Send media directly through LiveKit. Add warm workers based on active rooms, memory and dispatch delay.",
              ],
              [
                "Protect storage",
                "Pool database connections. Save each turn once. Limit concurrent grading jobs and monitor queue age.",
              ],
            ].map(([title, copy]) => (
              <li
                key={title}
                className="rounded-xl border border-white/15 bg-white/5 p-4"
              >
                <h3 className="mb-2 font-semibold text-blue-200">{title}</h3>
                <p className="text-sm leading-6">{copy}</p>
              </li>
            ))}
          </ol>
          <p>
            Room messages carry captions immediately. During a steady call the
            browser requests new turns every five seconds and the worker renews
            its lease every 2.5 seconds. At 10,000 calls that projects to about
            6,000 control requests per second, before turn saves, startup and
            recovery traffic.
          </p>
          <p>
            Neon PostgreSQL holds the interview state, worker leases and
            evaluation jobs. If traces show database contention, we could move
            short-lived coordination and rate limits to Redis. PostgreSQL would
            remain the source of truth for saved turns and deadlines.
          </p>
          <aside className="rounded-2xl bg-blue-950 p-5">
            <h3 className="font-semibold text-blue-200">Local simulation</h3>
            <p className="mt-2 text-sm leading-6">
              A local FastAPI and PostgreSQL run used 24 concurrent test clients
              across 1,000 synthetic sessions. All 2,000 requests succeeded. The
              95th percentile was 95 ms for a transcript update and 162 ms for a
              worker heartbeat. This test excluded WebRTC, speech providers,
              video and model inference. Live capacity at 10,000 calls remains
              unverified.
            </p>
          </aside>
        </section>
      </div>
    </main>
  );
}
