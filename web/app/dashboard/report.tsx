"use client";
import { useAuth } from "@clerk/nextjs";
import { Check, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Turn } from "../invite/session";
import { useApi } from "./api";
import { type Player, RecordingPlayer, type Segment } from "./recording-player";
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

type Result = {
  state: string;
  reason: string;
  revision: number;
  choice?: string;
  turns: Turn[];
  flags: { kind: string; created_at: string }[];
  anchors?: Record<string, string>;
  skills?: {
    skill: string;
    score: number | null;
    rationale: string;
    verification?: string;
    strength: string;
    gap: string;
    citations: { turn: string; start: number; quote: string }[];
  }[];
  recording?: { mode: "screen" | "audio"; status: string; expires_at: string };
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
  const [target, setTarget] = useState("");
  const player = useRef<Player>(null);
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
      ["finalizing", "pending", "running"].includes(data.state) ||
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
  function cite(turn: string, ms: number) {
    setTarget(turn);
    if (player.current) player.current.seek(ms);
    else
      document
        .getElementById(`turn-${turn}`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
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
          {data.state === "finalizing" && (
            <output>Saving the final answers before evaluation…</output>
          )}
          {data.state === "incomplete" && (
            <p>
              {data.reason?.startsWith("persistence_")
                ? "The transcript may be incomplete. No score was generated. Review the saved answers and contact the candidate before deciding."
                : "Interview closed without a full assessment."}
            </p>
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
              <h3 className="font-semibold">
                {data.recording.mode === "audio"
                  ? "Audio recording"
                  : "Screen recording"}{" "}
                · Private
              </h3>
              {data.recording.status === "available" ? (
                <>
                  {segments.length > 0 ? (
                    <RecordingPlayer
                      key={id}
                      ref={player}
                      path={path}
                      segments={segments}
                      turns={data.turns}
                      audioOnly={data.recording.mode === "audio"}
                    />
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
                            player.current?.stop();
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
          {data.skills?.some(
            (skill) => skill.score != null && !skill.verification,
          ) && (
            <p className="text-muted-foreground">
              This report predates the second evidence check. Verify each score
              against the original answers.
            </p>
          )}
          {data.anchors && (
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-semibold">
                How scores are checked
              </summary>
              <p className="my-2">
                Two model passes must agree on the level. Review the original
                answers before deciding.
              </p>
              {Object.entries(data.anchors).map(([score, label]) => (
                <p key={score} className="py-1">
                  <b>{score}/5</b> · {label}
                </p>
              ))}
            </details>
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
              {v.verification && (
                <p>
                  <b>Evidence check</b> · {v.verification}
                </p>
              )}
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
                    {segments.length ? (
                      <button
                        type="button"
                        className="font-medium text-primary hover:underline"
                        aria-label={`Play from ${time(t.start)}`}
                        onClick={() => cite(t.id, t.start)}
                      >
                        {time(t.start)}
                      </button>
                    ) : (
                      time(t.start)
                    )}{" "}
                    · {t.speaker === "candidate" ? "Candidate" : "Chakra AI"}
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

const metricNames: Record<string, string> = {
  endpoint: "Turn detection",
  stt: "Final transcription",
  first_token: "First model token",
  llm: "First screened question",
  tts: "First speech audio",
  playback: "Speech end to playback (estimate)",
  interrupted: "Interruptions",
  false_interruption: "False interruptions",
  reconnect: "Reconnects",
};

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
                  {metricNames[v.kind] ?? v.kind} · {v.samples} samples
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
