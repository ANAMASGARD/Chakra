"use client";

import { useTrackVolume } from "@livekit/components-react";
import {
  ArrowDown,
  Clock3,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Subtitles,
  VideoOff,
} from "lucide-react";
import Image from "next/image";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { AgentControlBar } from "@/components/agents-ui/agent-control-bar";
import { type Attempt, clock, type Turn } from "./session";
import s from "./stage.module.css";

type Draft = Pick<Turn, "speaker" | "content">;
type Controls = Omit<ComponentProps<typeof AgentControlBar>, "className">;
type Props = {
  attempt: Attempt;
  controls: Controls;
  status: string;
  video?: ReactNode;
  camera?: ReactNode;
  audio?: Parameters<typeof useTrackVolume>[0];
  draft?: Draft;
  alert?: string;
  soundButton?: ReactNode;
};

function Countdown({ attempt }: { attempt: Attempt }) {
  const { duration, deadline, serverTime } = attempt;
  const [remaining, setRemaining] = useState(duration * 60000);
  useEffect(() => {
    if (!deadline) return;
    const until =
      performance.now() + Date.parse(deadline) - Date.parse(serverTime);
    const tick = () => setRemaining(until - performance.now());
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [deadline, serverTime]);
  return (
    <span className={s.timer} role="timer" aria-label="Time remaining">
      <Clock3 />
      {clock(remaining)}
    </span>
  );
}

function VoiceOrb({ status, audio }: Pick<Props, "status" | "audio">) {
  // Keep volume updates scoped to the orb so transcript and controls stay still.
  const level = useTrackVolume(audio, {
    fftSize: 64,
    smoothingTimeConstant: 0.75,
  });
  return (
    <div className={s.voice}>
      <div
        className={s.orb}
        data-state={status}
        style={
          { "--level": audio ? Math.min(1, level * 2.4) : 0 } as CSSProperties
        }
      />
      <p>Chakra AI · {status}</p>
    </div>
  );
}

function Transcript({
  attempt,
  draft,
  showPortrait,
  hide,
}: {
  attempt: Attempt;
  draft?: Draft;
  showPortrait: boolean;
  hide: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const { turns, interviewer, candidateName } = attempt;
  const name = candidateName?.trim() || "You";
  const latest = turns.at(-1)?.id;
  const speech = draft?.content;
  useEffect(() => {
    const el = list.current;
    if (!el || !following) return;
    const observer = new ResizeObserver(() => {
      el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [following]);
  useEffect(() => {
    const el = list.current;
    if (el && following && (latest || speech)) el.scrollTop = el.scrollHeight;
  }, [following, latest, speech]);
  const rows = draft
    ? [...turns, { ...draft, id: "draft", complete: true, start: null }]
    : turns;
  return (
    <aside className={s.transcript} aria-label="Live transcript">
      <header>
        <Subtitles />
        <h2>Live transcript</h2>
        <button
          type="button"
          aria-label="Hide transcript"
          title="Hide transcript"
          onClick={hide}
        >
          <PanelRightClose />
        </button>
      </header>
      <div
        ref={list}
        className={s.entries}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollowing(el.scrollHeight - el.clientHeight - el.scrollTop < 42);
        }}
      >
        {!rows.length && (
          <p className={s.empty}>
            The conversation will appear here when you begin.
          </p>
        )}
        {rows.map((t) => (
          <article key={t.id}>
            <header>
              {t.speaker === "candidate" ? (
                <span className={s.initial} aria-hidden>
                  {name[0].toUpperCase()}
                </span>
              ) : showPortrait ? (
                <Image
                  alt=""
                  src={`/interviewers/${interviewer}.jpg`}
                  loading="eager"
                  width={26}
                  height={26}
                />
              ) : (
                <span className={s.miniOrb} aria-hidden />
              )}
              <strong>{t.speaker === "candidate" ? name : "Chakra AI"}</strong>
              <span>{t.start === null ? "Live" : clock(t.start)}</span>
            </header>
            <p dir="auto">
              {t.content}
              {!t.complete && <small> · Interrupted</small>}
            </p>
          </article>
        ))}
      </div>
      {!following && (
        <button
          className={s.latest}
          type="button"
          onClick={() => setFollowing(true)}
        >
          <ArrowDown /> Latest
        </button>
      )}
    </aside>
  );
}

export function RoomView({
  attempt,
  controls,
  status,
  video,
  camera,
  audio,
  draft,
  alert,
  soundButton,
}: Props) {
  const [show, setShow] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [screenError, setScreenError] = useState(false);
  useEffect(() => {
    const check = () => setFullscreen(Boolean(document.fullscreenElement));
    check();
    document.addEventListener("fullscreenchange", check);
    return () => document.removeEventListener("fullscreenchange", check);
  }, []);
  const { paused, busy, onVoiceOnly } = controls;
  const prompt =
    draft?.speaker === "interviewer"
      ? draft.content
      : attempt.turns.findLast((t) => t.speaker === "interviewer" && t.complete)
          ?.content;
  const recording = paused
    ? busy
      ? "Pausing"
      : "Paused"
    : attempt.recording === "none"
      ? "Transcript only"
      : attempt.capture === "active"
        ? "Recording"
        : "Preparing recording";
  const expandLabel = fullscreen ? "Exit fullscreen" : "Enter fullscreen";
  return (
    <main data-recruiter="" className={s.room}>
      <header className={s.header}>
        <Image
          src="/landing/chakra.svg"
          loading="eager"
          width={122}
          height={30}
          alt="Chakra"
          unoptimized
        />
        <h1>{attempt.role} interview</h1>
        <span className={s.record} data-active={recording === "Recording"}>
          {recording}
        </span>
        <Countdown attempt={attempt} />
        {!show && (
          <button
            type="button"
            aria-label="Show transcript"
            title="Show transcript"
            onClick={() => setShow(true)}
          >
            <PanelRightOpen />
          </button>
        )}
        {(attempt.waivers.fullscreen || !fullscreen) && (
          <button
            type="button"
            aria-label={expandLabel}
            title={expandLabel}
            onClick={async () => {
              try {
                if (document.fullscreenElement) await document.exitFullscreen();
                else await document.documentElement.requestFullscreen();
                setScreenError(false);
              } catch {
                setScreenError(true);
              }
            }}
          >
            {fullscreen ? <Minimize2 /> : <Maximize2 />}
          </button>
        )}
      </header>
      <div className={s.layout} data-transcript={show}>
        <section
          className={s.stage}
          data-video={Boolean(video)}
          data-paused={paused}
          aria-label="Interview"
        >
          {paused ? (
            <div className={s.rest}>
              <h2>{busy ? "Pausing interview…" : "Interview paused"}</h2>
              <p>
                {busy
                  ? "Stopping the session."
                  : "Devices and recording are off. The timer is still running."}
              </p>
            </div>
          ) : (
            <>
              {video ? (
                <>
                  <div className={s.video}>{video}</div>
                  <p className={s.badge}>Chakra AI · {status}</p>
                </>
              ) : (
                <VoiceOrb status={status} audio={audio} />
              )}
              {onVoiceOnly && (
                <button
                  type="button"
                  className={s.hideVideo}
                  onClick={onVoiceOnly}
                  title="Turn off interviewer video for this interview"
                  aria-label="Turn off interviewer video"
                >
                  <VideoOff />
                  <span>Voice only</span>
                </button>
              )}
              {camera && (
                <div className={s.self}>
                  {camera}
                  <span>You</span>
                </div>
              )}
            </>
          )}
          <div className={s.bottom}>
            {!paused && (
              <h2 className={s.question} dir="auto">
                {prompt ||
                  (controls.ready
                    ? "Your interview is starting"
                    : "Preparing your interview…")}
              </h2>
            )}
            {(alert || screenError) && (
              <p role="alert">{alert || "Fullscreen is unavailable."}</p>
            )}
            {soundButton}
            <AgentControlBar {...controls} className={s.controls} />
          </div>
        </section>
        {show && (
          <Transcript
            attempt={attempt}
            draft={draft}
            showPortrait={Boolean(video)}
            hide={() => setShow(false)}
          />
        )}
      </div>
    </main>
  );
}
