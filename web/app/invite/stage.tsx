"use client";
import {
  RoomAudioRenderer,
  RoomContext,
  useConnectionQualityIndicator,
  useVoiceAssistant,
} from "@livekit/components-react";
import { type Room, RoomEvent } from "livekit-client";
import {
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Settings2,
  Volume2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import s from "./interview.module.css";
import { type Attempt, clock, type Devices, type PauseReason } from "./session";

type Props = {
  room: Room;
  attempt: Attempt;
  devices: Devices;
  pause: (reason: PauseReason) => void;
  send: (kind: string, value?: number) => Promise<Attempt>;
  end: (withdraw?: boolean) => Promise<void>;
};
export function Stage(props: Props) {
  return (
    <RoomContext.Provider value={props.room}>
      <RoomAudioRenderer />
      <Console {...props} />
    </RoomContext.Provider>
  );
}
function Console({ room, attempt, devices, pause, send, end }: Props) {
  const { state, audioTrack } = useVoiceAssistant();
  const remoteAudio = audioTrack?.publication.audioTrack;
  const { quality } = useConnectionQualityIndicator({
    participant: room.localParticipant,
  });
  const [muted, setMuted] = useState(false),
    [show, setShow] = useState(true),
    [blocked, setBlocked] = useState(!room.canPlaybackAudio);
  const [remaining, setRemaining] = useState(attempt.duration * 60000);
  const [error, setError] = useState("");
  const turns = attempt.turns || [];
  const question = turns.findLast(
    (t) => t.speaker === "interviewer" && t.complete,
  );
  useEffect(() => {
    if (!attempt.deadline) return;
    const limit =
      performance.now() +
      Date.parse(attempt.deadline) -
      Date.parse(attempt.serverTime);
    const tick = () => setRemaining(Math.max(0, limit - performance.now()));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [attempt.deadline, attempt.serverTime]);
  useEffect(() => {
    const change = () => setBlocked(!room.canPlaybackAudio);
    room.on(RoomEvent.AudioPlaybackStatusChanged, change);
    return () => {
      room.off(RoomEvent.AudioPlaybackStatusChanged, change);
    };
  }, [room]);
  useEffect(() => {
    const track = remoteAudio;
    if (!track || blocked) return;
    const ctx = new AudioContext();
    const analyzer = ctx.createAnalyser();
    analyzer.fftSize = 1024;
    const src = ctx.createMediaStreamSource(
      new MediaStream([track.mediaStreamTrack]),
    );
    src.connect(analyzer);
    let last = 0;
    const sample = new Float32Array(analyzer.fftSize);
    const timer = setInterval(() => {
      if (devices.level() > 0.055 && !muted) last = performance.now();
      if (!last || ctx.state !== "running") return;
      analyzer.getFloatTimeDomainData(sample);
      if (sample.some((v) => Math.abs(v) > 0.018)) {
        const gap = Math.round(performance.now() - last);
        if (gap > 80 && gap < 15000) void send("playback", gap).catch(() => {});
        last = 0;
      }
    }, 50);
    return () => {
      clearInterval(timer);
      void ctx.close();
    };
  }, [remoteAudio, blocked, devices, muted, send]);
  const latest = turns.at(-1)?.id;
  useEffect(() => {
    if (latest) {
      const list = document.getElementById("chakra-transcript");
      if (list) list.scrollTop = list.scrollHeight;
    }
  }, [latest]);
  const ready = attempt.state === "running" && attempt.agentReady;
  return (
    <section className={s.room}>
      <div className={s.status}>
        <span>
          {ready ? quality : "Connecting"} ·{" "}
          {attempt.recording === "none"
            ? "Transcript only"
            : attempt.capture === "active"
              ? "● Recording"
              : "Preparing recording"}
        </span>
        <b>{clock(remaining)}</b>
      </div>
      <section className={s.stage}>
        <div className={s.orb} data-speaking={state === "speaking"} />
        <p>Chakra AI · {ready ? state : "Connecting"}</p>
        <h1>
          {ready
            ? (question?.content ?? "Your interview is starting")
            : attempt.capture === "failed"
              ? "Recording unavailable"
              : "Setting up your private room…"}
        </h1>
        {blocked && (
          <Button onClick={() => void room.startAudio()}>
            <Volume2 />
            Enable sound
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={s.controls}>
          <Button
            variant="outline"
            aria-pressed={muted}
            disabled={!ready && muted}
            onClick={async () => {
              if (muted) await devices.mic?.unmute();
              else await devices.mic?.mute();
              setMuted(!muted);
            }}
          >
            {muted ? <MicOff /> : <Mic />}
            {muted ? "Unmute" : "Mute"}
          </Button>
          <Button
            disabled={!ready || !question}
            variant="outline"
            onClick={() =>
              void send("repeat").catch(() =>
                setError("Cannot repeat yet. Check your connection."),
              )
            }
          >
            <RotateCcw />
            Repeat
          </Button>
          <Button variant="outline" onClick={() => pause("devices")}>
            <Settings2 />
            Devices
          </Button>
          <Button variant="destructive" onClick={() => void end()}>
            <PhoneOff />
            End interview
          </Button>
        </div>
        <div>
          <Button variant="ghost" onClick={() => setShow(!show)}>
            {show ? "Hide" : "Show"} transcript
          </Button>
          <Button variant="ghost" onClick={() => void end(true)}>
            Withdraw consent
          </Button>
        </div>
      </section>
      {show && (
        <aside className={s.transcript}>
          <h2>Live transcript</h2>
          <div id="chakra-transcript" aria-live="polite" role="log">
            {!turns.length && <p>Completed turns will appear here.</p>}
            {turns.map((t) => (
              <article key={t.id}>
                <small>
                  {t.speaker === "candidate" ? "You" : "Chakra AI"} ·{" "}
                  {clock(t.start)}
                  {!t.complete && " · Interrupted"}
                </small>
                <p>{t.content}</p>
              </article>
            ))}
          </div>
        </aside>
      )}
    </section>
  );
}
