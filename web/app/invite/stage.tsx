"use client";
import {
  AudioTrack,
  RoomContext,
  useAudioPlayback,
  useLocalParticipant,
  useTracks,
  useVoiceAssistant,
  VideoTrack,
} from "@livekit/components-react";
import {
  type RemoteParticipant,
  type Room,
  RoomEvent,
  Track,
} from "livekit-client";
import { useEffect, useRef, useState } from "react";
import { StartAudioButton } from "@/components/agents-ui/start-audio-button";
import { mergeTurns, readCaption } from "./captions";
import { RoomView } from "./room-view";
import {
  type Attempt,
  type Devices,
  type PauseReason,
  type Turn,
  voiceOnlyKey,
} from "./session";

type Props = {
  room?: Room;
  attempt: Attempt;
  devices: Devices;
  pause: (reason: PauseReason) => void;
  send: (kind: string, value?: number, speaker?: string) => Promise<Attempt>;
  end: (withdraw?: boolean) => Promise<void>;
  busy: boolean;
  resume: () => void;
};
export function Stage(props: Props) {
  const { room, attempt, resume, end, busy } = props;
  if (!room)
    return (
      <RoomView
        attempt={attempt}
        status="Paused"
        controls={{
          paused: true,
          ready: false,
          micEnabled: false,
          busy,
          onPause: resume,
          onEnd: end,
        }}
      />
    );
  return (
    <RoomContext.Provider value={room}>
      <Console {...props} room={room} />
    </RoomContext.Provider>
  );
}

function SelfPreview({ camera }: { camera: NonNullable<Devices["camera"]> }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    camera.attach(node);
    return () => {
      camera.detach(node);
    };
  }, [camera]);
  return <video ref={video} muted playsInline autoPlay />;
}

function useCaptions(room: Room, attempt: Attempt) {
  const [draft, setDraft] = useState<Pick<Turn, "speaker" | "content">>();
  const [incoming, setIncoming] = useState<Turn[]>([]);
  const identity = attempt.workerIdentity;
  useEffect(() => {
    setDraft(undefined);
    setIncoming([]);
    const receive = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (
        !identity ||
        participant?.identity !== identity ||
        topic !== "chakra.caption"
      )
        return;
      const message = readCaption(payload);
      if (!message) return;
      if ("turn" in message) {
        setIncoming((rows) => mergeTurns(rows, [message.turn]).slice(-16));
        setDraft((d) => (d?.speaker === message.turn.speaker ? undefined : d));
      } else setDraft(message);
    };
    room.on(RoomEvent.DataReceived, receive);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
    };
  }, [room, identity]);
  // HTTP catches up even when reliable room data is interrupted.
  const saved = attempt.turns;
  const last = saved.at(-1);
  const current =
    last &&
    draft?.speaker === last.speaker &&
    last.content.startsWith(draft.content)
      ? undefined
      : draft;
  return { turns: mergeTurns(saved, incoming), draft: current };
}

function Console({
  room,
  attempt,
  devices,
  pause,
  send,
  end,
}: Props & { room: Room }) {
  const { state } = useVoiceAssistant();
  const { isMicrophoneEnabled } = useLocalParticipant();
  const { canPlayAudio } = useAudioPlayback();
  const { turns, draft } = useCaptions(room, attempt);
  const [micPending, setMicPending] = useState(false);
  const [voiceOnly, setVoiceOnly] = useState(false);
  const [error, setError] = useState("");
  const tracks = useTracks([Track.Source.Microphone, Track.Source.Camera], {
    onlySubscribed: true,
  });
  const speaker = tracks.filter(
    (t) => t.participant.identity === attempt.speakerIdentity,
  );
  const switching = voiceOnly && attempt.output !== "voice";
  const audio =
    !switching && attempt.output !== "pending"
      ? speaker.find(
          (t) => t.source === Track.Source.Microphone && !t.publication.isMuted,
        )
      : undefined;
  const video =
    attempt.avatarAllowed &&
    !voiceOnly &&
    attempt.output === "avatar" &&
    speaker.find(
      (t) => t.source === Track.Source.Camera && !t.publication.isMuted,
    );
  const remoteAudio = audio?.publication.audioTrack;
  const muted = !isMicrophoneEnabled;
  const blocked = !canPlayAudio;
  const speakerId = audio?.participant.identity;
  // A new route can start before the next HTTP poll. Acknowledge only the
  // selected subscription, so the first words are audible after a switch.
  useEffect(() => {
    if (!attempt.waitingForAudio || blocked || !remoteAudio || !speakerId)
      return;
    let active = true;
    let retry: number | undefined;
    const listen = () =>
      void send("listening", undefined, speakerId).catch(() => {
        if (active) retry = window.setTimeout(listen, 1200);
      });
    listen();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [attempt.waitingForAudio, blocked, remoteAudio, speakerId, send]);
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
        if (gap > 80 && gap <= 60000)
          void send("playback", gap).catch(() => {});
        last = 0;
      }
    }, 50);
    return () => {
      clearInterval(timer);
      void ctx.close();
    };
  }, [remoteAudio, blocked, devices, muted, send]);

  const ready = attempt.state === "running" && attempt.agentReady && !switching;
  const status = switching
    ? "Switching to voice"
    : !ready
      ? "Connecting"
      : state === "speaking"
        ? "Speaking"
        : state === "thinking"
          ? "Thinking"
          : muted
            ? "Mic muted"
            : "Listening";
  async function stopVideo() {
    devices.voiceOnlyRequested = true;
    if (devices.mic) devices.mic.mediaStreamTrack.enabled = false;
    sessionStorage.setItem(voiceOnlyKey(attempt.id), "pending");
    setVoiceOnly(true);
    setError("");
    try {
      await send("voice_only");
      sessionStorage.removeItem(voiceOnlyKey(attempt.id));
    } catch {
      // Cut capture if revocation cannot be confirmed. Never re-enable video here.
      pause("disconnect");
    }
  }
  async function changeMic(enabled: boolean) {
    const mic = devices.mic;
    if (!mic || micPending || !ready) return;
    setMicPending(true);
    setError("");
    try {
      if (enabled) await mic.unmute();
      else await mic.mute();
    } catch {
      setError("Could not change the microphone. Check devices in More.");
    } finally {
      setMicPending(false);
    }
  }
  return (
    <>
      {audio && <AudioTrack trackRef={audio} />}
      <RoomView
        attempt={{ ...attempt, turns }}
        draft={draft}
        status={status}
        alert={error}
        video={video && <VideoTrack trackRef={video} muted />}
        camera={devices.camera && <SelfPreview camera={devices.camera} />}
        audio={
          ready
            ? state === "speaking"
              ? remoteAudio
              : !muted
                ? devices.mic
                : undefined
            : undefined
        }
        soundButton={<StartAudioButton label="Enable sound" />}
        controls={{
          paused: false,
          busy: false,
          ready,
          micEnabled: isMicrophoneEnabled && ready,
          micPending,
          onMicChange: changeMic,
          onPause: () => pause("pause"),
          onRepeat: turns.some((t) => t.speaker === "interviewer" && t.complete)
            ? () => {
                setError("");
                void send("repeat").catch(() =>
                  setError("Unable to repeat. Check your connection."),
                );
              }
            : undefined,
          onDevices: () => pause("devices"),
          onVoiceOnly:
            attempt.avatarAllowed && !voiceOnly ? stopVideo : undefined,
          onEnd: end,
        }}
      />
    </>
  );
}
