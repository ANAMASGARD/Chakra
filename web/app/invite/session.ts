import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";
import { request } from "../dashboard/api";
import { FramingCheck } from "./framing";
import type { Invite } from "./page";

export type Turn = {
  id: string;
  content: string;
  speaker: "candidate" | "interviewer";
  start: number;
  end: number;
  complete: boolean;
};
export type Waivers = { camera: boolean; fullscreen: boolean };
export type Mode = "none" | "audio" | "screen";
export type Interviewer = "mateo" | "zahra";
export const voiceOnlyKey = (id: string) => `chakra-voice-only-${id}`;
export type Attempt = Invite & {
  candidateName: string;
  interviewer: Interviewer;
  avatarAllowed: boolean;
  workerIdentity: string | null;
  waitingForAudio: boolean;
  speakerIdentity: string | null;
  output: "pending" | "voice" | "avatar";
  id: string;
  waivers: Waivers;
  state: "joining" | "running" | "paused" | "finalizing" | "finished";
  reason?: string;
  serverTime: string;
  deadline: string | null;
  recording: Mode;
  capture: string | null;
  agentReady: boolean;
  turns: Turn[];
};
export const action = <T = Attempt>(path: string, body?: object) =>
  request<T>(`public/attempts/${path}`, body);

function preview(track: MediaStreamTrack) {
  const video = document.createElement("video");
  video.playsInline = true;
  video.muted = true;
  video.srcObject = new MediaStream([track]);
  return video;
}

export type PauseReason =
  | "camera"
  | "face"
  | "fullscreen"
  | "hidden"
  | "disconnect"
  | "screen"
  | "pause"
  | "devices";
export class Devices {
  voiceOnlyRequested = false;
  mic?: LocalAudioTrack;
  camera?: LocalVideoTrack;
  display?: MediaStreamTrack;
  room?: Room;
  framing?: FramingCheck;
  frame?: HTMLVideoElement;
  private audio?: AudioContext;
  private meter?: AnalyserNode;
  private generation = 0;
  private framingTimeout?: number;
  async open(camera: boolean, videoId: string, audioId: string) {
    this.closeInputs();
    const generation = this.generation;
    const track = await createLocalAudioTrack({
      deviceId: audioId || undefined,
      echoCancellation: true,
      noiseSuppression: true,
    });
    if (generation !== this.generation) {
      track.stop();
      return;
    }
    this.mic = track;
    const audio = new AudioContext();
    this.audio = audio;
    this.meter = audio.createAnalyser();
    this.meter.fftSize = 4096;
    await audio.resume();
    if (generation !== this.generation) return;
    audio
      .createMediaStreamSource(new MediaStream([track.mediaStreamTrack]))
      .connect(this.meter);
    if (camera) {
      const video = await createLocalVideoTrack({
        deviceId: videoId || undefined,
        resolution: { width: 640, height: 480, frameRate: 20 },
      });
      if (generation !== this.generation) {
        video.stop();
        return;
      }
      this.camera = video;
      this.frame = preview(video.mediaStreamTrack);
      await this.frame.play();
      if (generation !== this.generation) return;
      // Show the camera immediately. Only model startup has a deadline, so
      // candidates can take as long as they need to grant permissions.
      this.framingTimeout = window.setTimeout(() => {
        if (this.generation === generation) this.framing = new FramingCheck();
      }, 8000);
      void FramingCheck.create().then((framing) => {
        if (generation !== this.generation || this.framing) {
          framing.close();
          return;
        }
        clearTimeout(this.framingTimeout);
        this.framing = framing;
      });
    }
  }
  level() {
    if (!this.meter) return 0;
    const samples = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const value of samples) peak = Math.max(peak, Math.abs(value));
    return peak;
  }
  face() {
    return (
      this.framing?.accepted(this.frame, this.camera?.mediaStreamTrack) ?? false
    );
  }
  async connect(client: string, pause: (reason: PauseReason) => void) {
    const generation = this.generation;
    const { url, token } = await action<{ url: string; token: string }>(
      "join",
      { client },
    );
    if (!this.mic || generation !== this.generation) return;
    const room = new Room({ disconnectOnPageLeave: true });
    this.room = room;
    room.on(RoomEvent.Disconnected, () => {
      if (this.room === room) pause("disconnect");
    });
    room.on(RoomEvent.Reconnecting, () => pause("disconnect"));
    await room.connect(url, token);
    if (this.room !== room) {
      await room.disconnect();
      return;
    }
    // Publish silence until the server confirms this connection is ready.
    // This also isolates local device checks during a fast refresh.
    this.mic.mediaStreamTrack.enabled = false;
    await room.localParticipant.publishTrack(this.mic, {
      source: Track.Source.Microphone,
    });
    if (this.display)
      await room.localParticipant.publishTrack(this.display, {
        source: Track.Source.ScreenShare,
        simulcast: false,
      });
    if (this.room === room)
      await action("events", {
        client,
        id: crypto.randomUUID(),
        kind: "ready",
        waitForAudio: true,
      });
    return room;
  }
  // Device retries must keep the separately authorized screen alive.
  closeInputs() {
    this.generation++;
    clearTimeout(this.framingTimeout);
    this.mic?.stop();
    this.camera?.stop();
    if (this.frame) this.frame.srcObject = null;
    this.frame = undefined;
    this.mic = undefined;
    this.camera = undefined;
    this.framing?.close();
    this.framing = undefined;
    void this.audio?.close();
    this.audio = undefined;
    this.meter = undefined;
  }
  closeDisplay() {
    if (this.display) {
      this.display.onended = null;
      this.display.stop();
      this.display = undefined;
    }
  }
  close() {
    const room = this.room;
    this.room = undefined;
    this.closeDisplay();
    this.closeInputs();
    if (room) void room.disconnect();
  }
}

export function clock(ms: number) {
  const s = Math.ceil(Math.max(ms, 0) / 1000);
  return [Math.floor(s / 60), s % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
