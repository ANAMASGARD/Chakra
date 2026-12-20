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
export type Attempt = Invite & {
  id: string;
  waivers: Waivers;
  state: "joining" | "running" | "paused" | "finished";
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

// Only one video uplink. Desktop sound never enters the recording.
export async function share(
  camera: LocalVideoTrack | undefined,
  stopped: () => void,
) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "monitor" },
    audio: false,
  });
  const display = stream.getVideoTracks()[0];
  const screen = preview(display);
  const inset = camera ? preview(camera.mediaStreamTrack) : null;
  let timer = 0;
  let composite: MediaStreamTrack | undefined;
  const close = () => {
    window.clearInterval(timer);
    display.removeEventListener("ended", stopped);
    display.stop();
    composite?.stop();
    screen.srcObject = null;
    if (inset) inset.srcObject = null;
  };
  try {
    if (display.getSettings().displaySurface !== "monitor")
      throw Error("Select Entire Screen in the browser picker.");
    display.addEventListener("ended", stopped, { once: true });
    await screen.play();
    if (!inset) return { track: display, close };
    await inset.play();
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw Error("Screen capture is unavailable on this browser.");
    const draw = () => {
      const zoom = Math.min(
        canvas.width / screen.videoWidth,
        canvas.height / screen.videoHeight,
      );
      const w = screen.videoWidth * zoom,
        h = screen.videoHeight * zoom;
      ctx.fillStyle = "#101521";
      ctx.fillRect(0, 0, 1280, 720);
      ctx.drawImage(screen, (1280 - w) / 2, (720 - h) / 2, w, h);
      const height = Math.min(
        180,
        (208 * inset.videoHeight) / inset.videoWidth,
      );
      ctx.drawImage(inset, 1056, 704 - height, 208, height);
    };
    draw();
    timer = window.setInterval(draw, 1000 / 15);
    composite = canvas.captureStream(15).getVideoTracks()[0];
    return { track: composite, close };
  } catch (error) {
    close();
    throw error;
  }
}

export type PauseReason =
  | "camera"
  | "face"
  | "fullscreen"
  | "hidden"
  | "disconnect"
  | "screen"
  | "devices";
export class Devices {
  mic?: LocalAudioTrack;
  camera?: LocalVideoTrack;
  display?: Awaited<ReturnType<typeof share>>;
  room?: Room;
  detector?: import("@mediapipe/tasks-vision").FaceDetector;
  frame?: HTMLVideoElement;
  private audio?: AudioContext;
  private meter?: AnalyserNode;
  private generation = 0;
  async open(camera: boolean, videoId: string, audioId: string) {
    this.close();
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
      const { FaceDetector, FilesetResolver } = await import(
        "@mediapipe/tasks-vision"
      );
      const detector = await FaceDetector.createFromOptions(
        await FilesetResolver.forVisionTasks("/vision"),
        {
          baseOptions: { modelAssetPath: "/blaze_face_short_range.tflite" },
          runningMode: "VIDEO",
          minDetectionConfidence: 0.55,
        },
      );
      if (generation !== this.generation) {
        detector.close();
        return;
      }
      this.detector = detector;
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
    if (!this.frame) return !this.camera;
    if (!this.detector || this.frame.readyState < 2) return false;
    const faces = this.detector.detectForVideo(
      this.frame,
      performance.now(),
    ).detections;
    return (
      faces.length === 1 &&
      (faces[0].boundingBox?.width ?? 0) > this.frame.videoWidth * 0.12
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
      await room.localParticipant.publishTrack(this.display.track, {
        source: Track.Source.ScreenShare,
        simulcast: false,
      });
    if (this.room === room)
      await action("events", {
        client,
        id: crypto.randomUUID(),
        kind: "ready",
      });
    return room;
  }
  close() {
    this.generation++;
    const room = this.room;
    this.room = undefined;
    this.display?.close();
    this.display = undefined;
    this.mic?.stop();
    this.camera?.stop();
    if (this.frame) this.frame.srcObject = null;
    this.frame = undefined;
    this.mic = undefined;
    this.camera = undefined;
    this.detector?.close();
    this.detector = undefined;
    void this.audio?.close();
    this.audio = undefined;
    this.meter = undefined;
    if (room) void room.disconnect();
  }
}

export function clock(ms: number) {
  const s = Math.ceil(Math.max(ms, 0) / 1000);
  return [Math.floor(s / 60), s % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
