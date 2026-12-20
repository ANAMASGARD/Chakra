import {
  ArrowRight,
  ArrowRightLeft,
  AudioLines,
  Database,
  Radio,
  ShieldCheck,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { display, sans } from "../fonts";

export const metadata = {
  title: "How Chakra works | Architecture",
  description:
    "Follow a voice interview from invitation to verified quotes, including recovery and a capacity estimate for 10,000 interviews.",
};

const paths = [
  {
    name: "Access",
    icon: ShieldCheck,
    nodes: [
      ["Next.js", "Recruiter or candidate"],
      ["FastAPI", "Identity, consent, token"],
      ["Neon Postgres", "Rubric and deadline"],
    ],
  },
  {
    name: "Live audio",
    icon: AudioLines,
    nodes: [
      ["Browser", "Microphone and speaker"],
      ["LiveKit room", "Two-way WebRTC"],
      ["Chakra worker", "Listen, decide, speak"],
    ],
  },
  {
    name: "Evidence",
    icon: Database,
    nodes: [
      ["Chakra worker", "Completed turns"],
      ["FastAPI + Neon", "Save and verify quotes"],
      ["Recruiter", "Review and decide"],
    ],
  },
];

const chapters = [
  {
    id: "voice",
    title: "When should the AI ask more?",
    steps: [
      "Gnani Prisma · transcribe",
      "GPT-6 Luna · ask",
      "Gnani Timbre · speak",
    ],
    copy: [
      "A recruiter signs in with Clerk, sets the role, time and rubric, then shares a link. The candidate verifies an email code, meets the AI and chooses what to record. FastAPI freezes the rubric and starts the clock once both sides and any recorder are ready.",
      "“I made search faster” invites a follow-up like “How did you check that the change worked?” The worker asks one question at a time, allows up to two probes per topic and moves on when the evidence or time budget says to. Silero detects speech so the candidate can interrupt.",
      "With permission, a background job indexes résumé, LinkedIn PDF and GitHub passages in pgvector. The worker can use them to ask better questions. General interviews skip retrieval. Only the candidate’s answers can support a score.",
    ],
  },
  {
    id: "recovery",
    title: "What survives a refresh?",
    steps: ["Connection drops", "Recheck the attempt", "Resume with time left"],
    copy: [
      "If you refresh with five minutes left and return a minute later, you have four minutes left. FastAPI restores the saved topic, transcript and original deadline. A pause stops capture while the clock keeps running.",
      "A worker renews its right to write for 15 seconds at a time. After a crash, a replacement can take over when that lease expires. Retrying the same session and turn ID saves one answer. Speech that never reached storage can still be lost.",
      "Transcript only stores no media. For audio or screen recording with a camera inset and both voices, LiveKit Egress writes to private R2 storage. Resuming can start a new segment. FastAPI checks recruiter access for playback. Simli interviewer video requires separate consent.",
    ],
  },
  {
    id: "review",
    title: "Can a reviewer check the score?",
    steps: [
      "Confirm the final save",
      "Match exact quotes",
      "Recheck the grade",
    ],
    copy: [
      "We found that pressing End could lock out the worker while the last answer was still saving. Now capture stops immediately and the worker has up to 15 seconds from cutoff to confirm its saved turn count. A missing confirmation sends the transcript to manual review without a score.",
      "FastAPI checks each quote against a completed candidate turn and its timestamp. A second pass of the same model sees the rubric and cited answers without the proposed grade. Weak evidence or disagreement leaves that skill unscored and hides the overall average.",
      "The recruiter can open the answer at its timestamp, replay available media and decide whether to advance or reject. A second pass can catch inconsistencies, but both passes can share a bias. Human comparisons across languages remain an open check.",
    ],
  },
];

export default function Architecture() {
  return (
    <main
      className={`${sans.className} ${display.variable} bg-linear-to-b from-orange-100 via-[#f8f9ff] via-[32%] to-white text-[#181936]`}
    >
      <article className="mx-auto max-w-5xl px-5 pb-20 sm:px-8">
        <header className="flex items-center justify-between py-7">
          <Link href="/">
            <Image
              src="/landing/chakra.svg"
              alt="Chakra home"
              width={112}
              height={28}
            />
          </Link>
          <a className="text-sm underline underline-offset-4" href="#scale">
            Capacity estimate ↓
          </a>
        </header>
        <p className="mt-10 mb-4 text-xs font-bold tracking-[.2em] text-indigo-800 uppercase">
          System architecture
        </p>
        <h1 className="font-[family-name:var(--font-display)] text-5xl tracking-tight text-balance sm:text-7xl">
          Inside a voice interview
        </h1>
        <p className="my-6 max-w-2xl text-lg leading-relaxed text-slate-700">
          Audio travels directly through LiveKit so a conversation can flow.
          FastAPI keeps the clock and the evidence in Postgres so a browser
          refresh can’t reset either.
        </p>
        <figure className="rounded-3xl bg-[#171939] px-5 py-3 text-white shadow-xl shadow-indigo-950/10 sm:px-8">
          {paths.map(({ name, icon: Icon, nodes }, index) => {
            const Connector = index === 1 ? ArrowRightLeft : ArrowRight;
            return (
              <div
                key={name}
                className="grid items-center gap-4 border-b border-white/15 py-5 last:border-0 md:grid-cols-[8rem_1fr]"
              >
                <h2 className="flex items-center gap-2 font-semibold text-orange-200">
                  <Icon size={19} aria-hidden />
                  {name}
                </h2>
                <ol className="flex flex-col items-center gap-2 sm:flex-row">
                  {nodes.map(([title, detail], i) => (
                    <li key={title} className="contents">
                      {i > 0 && (
                        <Connector
                          className="size-5 shrink-0 rotate-90 text-indigo-300 sm:rotate-0"
                          aria-hidden
                        />
                      )}
                      <div className="w-full flex-1 rounded-xl border border-white/15 bg-white/7 px-2 py-3 text-center">
                        <strong className="font-semibold">{title}</strong>
                        <p className="text-sm text-indigo-100">{detail}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            );
          })}
        </figure>
        <nav
          aria-label="Article sections"
          className="my-9 flex flex-wrap gap-x-7 gap-y-3 font-medium text-indigo-800"
        >
          {chapters.map(({ id }, i) => (
            <a key={id} href={`#${id}`} className="hover:underline">
              {["Conversation", "Recovery", "Scoring"][i]} ↓
            </a>
          ))}
          <a href="#scale" className="hover:underline">
            Monitoring and scale ↓
          </a>
        </nav>
        {chapters.map(({ id, title, steps, copy }, i) => (
          <section
            key={id}
            id={id}
            className="border-t border-indigo-950/15 py-12"
          >
            <h2 className="flex gap-4 text-3xl font-medium tracking-tight sm:text-4xl">
              <span className="font-mono text-xl text-indigo-700">
                0{i + 1}
              </span>
              {title}
            </h2>
            <ol className="my-7 flex flex-col items-center gap-2 sm:flex-row">
              {steps.map((step, j) => (
                <li key={step} className="contents">
                  {j > 0 && (
                    <ArrowRight
                      aria-hidden
                      className="shrink-0 rotate-90 text-indigo-600 sm:rotate-0"
                    />
                  )}
                  <span className="w-full flex-1 rounded-xl bg-indigo-100 p-4 text-center font-semibold text-indigo-950">
                    {step}
                  </span>
                </li>
              ))}
            </ol>
            <div className="max-w-3xl space-y-4 text-lg leading-8 text-slate-700">
              {copy.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </section>
        ))}
        <section
          id="scale"
          className="space-y-6 rounded-3xl bg-[#171939] p-6 leading-7 text-indigo-50 sm:p-10"
        >
          <h2 className="flex items-center gap-3 text-3xl font-medium tracking-tight">
            <Radio aria-hidden className="shrink-0 text-orange-200" />
            What would 10,000 live interviews take?
          </h2>
          <p>
            Analytics tracks median and p95 time from the end of speech to
            estimated browser playback. Audio levels approximate what the
            candidate hears. OpenTelemetry sends stage timings, interruptions,
            reconnects and failures to Grafana without transcript text.
          </p>
          <div className="rounded-2xl bg-white/10 p-5">
            <h3 className="font-semibold text-orange-200">
              Measured locally · API only
            </h3>
            <p>
              24 clients exercised 1,000 synthetic sessions. All 2,000 requests
              succeeded. The p95 was 227 ms for transcript updates and 219 ms
              for heartbeats. This excluded WebRTC, recording, speech and model
              calls.
            </p>
          </div>
          <h3 className="font-semibold text-orange-200">
            Projection · 10,000 simultaneous calls
          </h3>
          <p>
            At 30 minutes per call, steady traffic means 5.6 starts per second.
            A heartbeat every 2.5 seconds plus a browser poll every 5 seconds
            adds up to roughly 6,000 requests per second before turn saves,
            starts or reconnects.
          </p>
          <ol className="list-decimal space-y-3 pl-5 marker:text-orange-200">
            <li>
              Limit new rooms by regional provider quotas. Plan for 10,000
              transcription streams and up to 10,000 recording jobs. Reserve
              capacity for reconnects.
            </li>
            <li>
              Keep workers warm near each region. Scale on active rooms, memory
              and dispatch delay. Measure playback latency under real media
              load.
            </li>
            <li>
              Pool database connections and limit concurrent grading jobs. Watch
              queue age and lock waits before moving short-lived leases to
              Redis. Keep deadlines and answers in Postgres.
            </li>
          </ol>
        </section>
        <footer className="mt-8 flex flex-wrap justify-between gap-4 text-indigo-800 underline underline-offset-4">
          <a href="https://github.com/ANAMASGARD/Chakra/blob/main/DEVLOG.md">
            Read the developer log ↗
          </a>
          <Link href="/">Back to Chakra</Link>
        </footer>
      </article>
    </main>
  );
}
