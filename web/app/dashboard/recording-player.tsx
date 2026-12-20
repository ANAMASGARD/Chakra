"use client";

import { Download, FastForward, LockKeyhole, Play, Rewind } from "lucide-react";
import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import type { Turn } from "../invite/session";
import { useApi } from "./api";

export type Segment = { id: string; start: number; end: number; state: string };
export type Player = { seek: (ms: number) => void; stop: () => void };

function mediaUrl(path: string, segment: Segment) {
  return `/api/v1/${path}/media/${segment.id}`;
}

export function RecordingPlayer({
  ref,
  path,
  segments,
  turns,
  audioOnly,
}: {
  ref: Ref<Player>;
  path: string;
  segments: Segment[];
  turns: Turn[];
  audioOnly: boolean;
}) {
  const api = useApi();
  const player = useRef<HTMLVideoElement>(null);
  const [selected, setSelected] = useState(segments[0].id);
  const active = segments.find((s) => s.id === selected) ?? segments[0];
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const pending = useRef<number | null>(null);
  const authorize = useCallback(() => api(`${path}/playback`, {}), [api, path]);

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        await authorize();
        if (!disposed) setAuthorized(true);
      } catch {
        if (disposed) return;
        player.current?.pause();
        setAuthorized(false);
        setLoading(false);
        setError("Recording access expired. Reopen the report to try again.");
      }
    };
    void refresh();
    const timer = setInterval(refresh, 240000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [authorize]);

  function playAt(seconds: number) {
    const media = player.current;
    if (!media) return;
    media.currentTime = Math.max(0, seconds);
    media.playbackRate = speed;
    void media.play().catch((e) => {
      if (e.name !== "AbortError") setError("Press play to continue.");
    });
  }

  function select(segment: Segment, ms: number) {
    setError("");
    const seconds = Math.max(0, ms - segment.start) / 1000;
    const media = player.current;
    if (active.id === segment.id && media?.readyState) {
      playAt(seconds);
    } else {
      pending.current = seconds;
      setLoading(true);
      setSelected(segment.id);
    }
  }

  useImperativeHandle(ref, () => ({
    seek(ms) {
      const part = segments.find((s) => ms >= s.start && ms < s.end);
      if (!part) {
        setError("This timestamp falls outside the saved recording.");
        return;
      }
      select(part, ms);
      player.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    stop() {
      const video = player.current;
      video?.pause();
      video?.removeAttribute("src");
      video?.load();
    },
  }));

  function skip(seconds: number) {
    const video = player.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.max(
      0,
      Math.min(video.duration, video.currentTime + seconds),
    );
  }

  async function download() {
    try {
      await authorize();
      const link = document.createElement("a");
      link.href = `${mediaUrl(path, active)}?download=true`;
      link.download = `chakra-${active.id}.mp4`;
      link.click();
    } catch {
      setError(
        "Could not authorize the download. Reopen the report and retry.",
      );
    }
  }

  return (
    <section aria-label="Recording player" className="grid min-w-0 gap-3">
      <div className="relative overflow-hidden rounded-xl bg-slate-950">
        {/* biome-ignore lint/a11y/useMediaCaption: Timestamped captions are attached with addTextTrack below. */}
        <video
          ref={player}
          controls
          playsInline
          preload="metadata"
          aria-label="Interview recording"
          className={
            audioOnly
              ? "h-16 w-full"
              : "block aspect-video w-full max-h-[48dvh]"
          }
          src={authorized ? mediaUrl(path, active) : undefined}
          onError={() => {
            setLoading(false);
            setError(
              "This browser could not play the recording. Try the MP4 download.",
            );
          }}
          onLoadedMetadata={(event) => {
            const media = event.currentTarget;
            setLoading(false);
            media.playbackRate = speed;
            const track =
              media.textTracks[0] ??
              media.addTextTrack("captions", "Interview transcript");
            if (track && typeof VTTCue !== "undefined") {
              const mode = track.mode;
              track.mode = "hidden";
              for (const cue of Array.from(track.cues ?? []))
                track.removeCue(cue);
              for (const t of turns) {
                const start = Math.max(0, (t.start - active.start) / 1000);
                const end = Math.min(
                  media.duration,
                  (t.end - active.start) / 1000,
                );
                if (end <= start) continue;
                const name =
                  t.speaker === "candidate" ? "Candidate" : "Chakra AI";
                track.addCue(
                  new VTTCue(
                    start,
                    end,
                    `${name} · ${t.content.replaceAll("<", "&lt;")}`,
                  ),
                );
              }
              track.mode = mode === "showing" ? "showing" : "hidden";
            }
            if (pending.current !== null) {
              playAt(pending.current);
              pending.current = null;
            }
          }}
          onEnded={() => {
            const next = segments[segments.indexOf(active) + 1];
            if (next) select(next, next.start);
          }}
        />
        {loading && (
          <output className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-white">
            Loading recording…
          </output>
        )}
      </div>
      {segments.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {segments.map((part, index) => (
            <Button
              key={part.id}
              size="sm"
              variant={part.id === active.id ? "default" : "outline"}
              aria-pressed={part.id === active.id}
              onClick={() => select(part, part.start)}
            >
              <Play /> Part {index + 1}
            </Button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={loading || !authorized}
          aria-label="Rewind 10 seconds"
          onClick={() => skip(-10)}
        >
          <Rewind />
          10s
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={loading || !authorized}
          aria-label="Forward 10 seconds"
          onClick={() => skip(10)}
        >
          10s
          <FastForward />
        </Button>
        <select
          aria-label="Playback speed"
          className="h-8 cursor-pointer rounded-lg border bg-card px-2 font-medium tabular-nums"
          value={speed}
          onChange={(e) => {
            const rate = Number(e.target.value);
            setSpeed(rate);
            if (player.current) player.current.playbackRate = rate;
          }}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((rate) => (
            <option key={rate} value={rate}>
              {rate}×
            </option>
          ))}
        </select>
        <Button
          size="sm"
          className="sm:ml-auto"
          disabled={!authorized}
          onClick={download}
        >
          <Download />
          {segments.length > 1
            ? `Download part ${segments.indexOf(active) + 1}`
            : "Download MP4"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <p className="flex gap-1.5 text-xs text-muted-foreground">
        <LockKeyhole className="size-4 shrink-0" />
        Keep downloads private. Deleting the recording here won’t remove
        downloaded copies.
      </p>
    </section>
  );
}
