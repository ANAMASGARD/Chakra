"use client";
import { useAuth } from "@clerk/nextjs";
import { Check, Play, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Turn } from "../invite/session";
import { useApi } from "./api";
import type { Candidate } from "./workspace";

function time(ms: number) {
  const sec = Math.floor(ms / 1000);
  return [Math.floor(sec / 60), sec % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export function Access({
  person,
  refresh,
}: {
  person: Candidate;
  refresh: () => Promise<void>;
}) {
  const api = useApi();
  const [camera, setCamera] = useState(!!person.waiveCamera),
    [fullscreen, setFullscreen] = useState(!!person.waiveFullscreen);
  const [message, setMessage] = useState("");
  if (person.attemptId || person.status === "Expired") return null;
  return (
    <details className="rounded-xl border p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Candidate accommodations
      </summary>
      <div className="mt-3 grid gap-3">
        <p>These exceptions apply only to this candidate’s next interview.</p>
        <label>
          <input
            type="checkbox"
            checked={camera}
            onChange={(e) => setCamera(e.target.checked)}
          />{" "}
          Waive camera check
        </label>
        <label>
          <input
            type="checkbox"
            checked={fullscreen}
            onChange={(e) => setFullscreen(e.target.checked)}
          />{" "}
          Waive fullscreen check
        </label>
        <Button
          onClick={async () => {
            try {
              await api(`candidates/${person.id}/accommodations`, {
                camera,
                fullscreen,
              });
              await refresh();
              setMessage("Saved for this candidate.");
            } catch (e) {
              setMessage((e as Error).message);
            }
          }}
        >
          Save accommodations
        </Button>
        {message && <output>{message}</output>}
      </div>
    </details>
  );
}

type Segment = { id: string; start: number; end: number; state: string };
type Result = {
  state: string;
  reason: string;
  revision: number;
  choice?: string;
  turns: Turn[];
  flags: { kind: string; created_at: string }[];
  skills?: {
    skill: string;
    score: number | null;
    rationale: string;
    strength: string;
    gap: string;
    citations: { turn: string; start: number; quote: string }[];
  }[];
  recording?: { status: string; expires_at: string };
  segments: Segment[];
};
export function Report({
  id,
  refresh,
}: {
  id: string;
  refresh: () => Promise<void>;
}) {
  const api = useApi();
  const { getToken } = useAuth();
  const [data, setData] = useState<Result>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [target, setTarget] = useState(""),
    [selected, setSelected] = useState("");
  const player = useRef<HTMLVideoElement>(null);
  const path = `attempts/${id}`;
  const load = useCallback(async () => {
    try {
      setData(await api<Result>(`${path}/report`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [api, path]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!data) return;
    if (
      ["pending", "running"].includes(data.state) ||
      data.recording?.status === "deleting" ||
      data.segments.some((s) =>
        ["stopping", "starting", "active"].includes(s.state),
      )
    ) {
      const t = window.setTimeout(load, 3000);
      return () => clearTimeout(t);
    }
  }, [data, load]);
  const segments =
    data?.segments.filter(
      (s) => s.state === "complete" && s.start != null && s.end != null,
    ) ?? [];
  async function perform(job: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await job();
      await Promise.all([refresh(), load()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function play(segment: Segment, ms: number) {
    try {
      await api(`${path}/playback`, {});
      const video = player.current;
      if (!video) return;
      setSelected(segment.id);
      video.src = `/api/v1/${path}/media/${segment.id}`;
      video.currentTime = Math.max(0, ms - segment.start) / 1000;
      await video.play();
      setError("");
    } catch {
      setError("Playback unavailable. Reopen the recording to refresh access.");
    }
  }
  function cite(turn: string, ms: number) {
    setTarget(turn);
    document
      .getElementById(`turn-${turn}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
    const segment = segments.find((s) => ms >= s.start && ms < s.end);
    if (segment) void play(segment, ms);
    else if (data?.recording?.status === "available")
      setError("No media was saved at this timestamp.");
  }
  useEffect(() => {
    if (!selected) return;
    const timer = setInterval(
      () =>
        void api(`${path}/playback`, {}).catch(() => player.current?.pause()),
      240000,
    );
    return () => clearInterval(timer);
  }, [api, path, selected]);
  return (
    <div className="grid gap-5 text-sm">
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!data && !error && <output>Loading interview evidence…</output>}
      {data && (
        <>
          {data.state === "failed" && (
            <Button
              disabled={busy}
              onClick={() => perform(() => api(`${path}/retry`, {}))}
            >
              Retry evaluation
            </Button>
          )}
          {["pending", "running"].includes(data.state) && (
            <output>Checking evidence against the rubric…</output>
          )}
          {data.state === "incomplete" && (
            <p>Interview closed without a full assessment.</p>
          )}
          {data.state === "ready" && (
            <p className="text-muted-foreground">
              AI-generated review. Check the quoted answers before deciding.
              {data.recording?.status === "available" &&
                " Select a quote to hear the original audio. Transcription can miss technical terms."}
            </p>
          )}
          {data.recording && (
            <div className="grid gap-2 rounded-2xl border p-4">
              <h3 className="font-semibold">Private recording</h3>
              {data.recording.status === "available" ? (
                <>
                  {segments.length > 0 ? (
                    <>
                      <video
                        ref={player}
                        controls
                        playsInline
                        controlsList="nodownload"
                        className="max-h-80 w-full rounded-lg bg-black"
                        onEnded={() => {
                          const next =
                            segments[
                              segments.findIndex((s) => s.id === selected) + 1
                            ];
                          if (next) void play(next, next.start);
                        }}
                        aria-label="Interview recording"
                      >
                        <track kind="captions" />
                      </video>
                      <div className="flex flex-wrap gap-2">
                        {segments.map((s, i) => (
                          <Button
                            variant="outline"
                            key={s.id}
                            onClick={() => play(s, s.start)}
                          >
                            <Play />
                            Part {i + 1} · {time(Math.max(0, s.start))}
                          </Button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p>
                      {data.segments.some((s) => s.state === "failed")
                        ? "Recording failed."
                        : "No playback available yet."}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <small>
                      Expires{" "}
                      {new Date(data.recording.expires_at).toLocaleDateString()}
                    </small>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            "Permanently delete all recording segments? The transcript and report will remain.",
                          )
                        )
                          void perform(async () => {
                            player.current?.pause();
                            setSelected("");
                            const r = await fetch(`/api/v1/${path}/recording`, {
                              method: "DELETE",
                              headers: {
                                Authorization: `Bearer ${await getToken()}`,
                              },
                            });
                            if (!r.ok)
                              throw Error("Could not delete the recording.");
                          });
                      }}
                    >
                      <Trash2 />
                      Delete recording
                    </Button>
                  </div>
                </>
              ) : (
                <output>
                  {data.recording.status === "deleted"
                    ? "Recording deleted"
                    : "Removing recording…"}
                </output>
              )}
            </div>
          )}
          {data.skills?.map((v, i) => (
            <section
              className="grid gap-2 rounded-xl border p-4"
              key={v.skill + String(i)}
            >
              <h3 className="flex justify-between gap-3 text-base font-semibold">
                {v.skill}
                <span>
                  {v.score === null
                    ? "Insufficient evidence"
                    : `${v.score} / 5`}
                </span>
              </h3>
              <p>{v.rationale}</p>
              {v.strength && (
                <p>
                  <b>Strength</b> · {v.strength}
                </p>
              )}
              {v.gap && (
                <p>
                  <b>Gap</b> · {v.gap}
                </p>
              )}
              {v.citations.map((c) => (
                <button
                  key={c.turn + c.quote}
                  type="button"
                  className="cursor-pointer rounded-lg bg-primary/10 p-3 text-left hover:underline"
                  onClick={() => cite(c.turn, c.start)}
                >
                  <b>{time(c.start)}</b> · “{c.quote}”
                </button>
              ))}
            </section>
          ))}
          <section>
            <h3 className="mb-2 font-semibold">Transcript</h3>
            <div className="max-h-72 overflow-auto rounded-xl border">
              {data.turns.map((t) => (
                <article
                  key={t.id}
                  id={`turn-${t.id}`}
                  className={target === t.id ? "bg-primary/10 p-3" : "p-3"}
                >
                  <small>
                    {time(t.start)} ·{" "}
                    {t.speaker === "candidate" ? "Candidate" : "Chakra AI"}
                    {!t.complete && " · Interrupted"}
                  </small>
                  <p>{t.content}</p>
                </article>
              ))}
            </div>
          </section>
          {data.flags.length > 0 && (
            <details>
              <summary>Session events · Excluded from scoring</summary>
              {data.flags.map((f) => (
                <p key={f.created_at + f.kind}>
                  {new Date(f.created_at).toLocaleTimeString()} · {f.kind}
                </p>
              ))}
            </details>
          )}
          {data.state === "ready" && (
            <div className="flex flex-wrap gap-2">
              {["Reviewed", "Advanced", "Rejected"].map((choice) => (
                <Button
                  key={choice}
                  variant={data.choice === choice ? "default" : "outline"}
                  disabled={busy || data.choice === choice}
                  onClick={() =>
                    perform(() =>
                      api(`${path}/decision`, {
                        requestId: crypto.randomUUID(),
                        revision: data.revision,
                        choice,
                      }),
                    )
                  }
                >
                  {data.choice === choice ? (
                    <>
                      <Check />
                      {choice}
                    </>
                  ) : choice === "Reviewed" ? (
                    "Mark reviewed"
                  ) : choice === "Advanced" ? (
                    "Advance"
                  ) : (
                    "Reject"
                  )}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function VoiceStats() {
  const api = useApi();
  const [stats, setStats] = useState<
    { kind: string; samples: number; p50: number | null; p95: number | null }[]
  >([]);
  useEffect(() => {
    void api<typeof stats>("voice-metrics")
      .then(setStats)
      .catch(() => {});
  }, [api]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Conversation quality</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 text-sm">
        {stats.length
          ? stats.map((v) => (
              <div
                key={v.kind}
                className="flex flex-wrap justify-between gap-2"
              >
                <span>
                  {v.kind === "playback"
                    ? "Speech end to playback (estimate)"
                    : v.kind}{" "}
                  · {v.samples} samples
                </span>
                {v.p50 != null &&
                  v.p95 != null &&
                  !v.kind.includes("interrupt") && (
                    <span>
                      p50 {Math.round(v.p50)} ms · p95 {Math.round(v.p95)} ms
                    </span>
                  )}
              </div>
            ))
          : "No interview measurements yet."}
      </CardContent>
    </Card>
  );
}
