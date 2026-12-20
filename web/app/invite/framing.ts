export type Framing = "waiting" | "position" | "ready" | "manual";

type Detector = {
  detectForVideo(
    source: HTMLVideoElement | HTMLCanvasElement,
    timestamp: number,
  ): {
    detections: { boundingBox?: { width: number } }[];
  };
  close(): void;
};

type FrameCanvas = Pick<CanvasRenderingContext2D, "canvas" | "drawImage">;

// One check per camera stream. Never carry a confirmation across devices.
export class FramingCheck {
  private canvas?: FrameCanvas;
  private confirmed = false;
  private timestamp = 0;

  constructor(
    private detector?: Detector,
    private createCanvas: () => FrameCanvas | null = () =>
      document.createElement("canvas").getContext("2d"),
  ) {}

  static async create() {
    try {
      const { FaceDetector, FilesetResolver } = await import(
        "@mediapipe/tasks-vision"
      );
      return new FramingCheck(
        await FaceDetector.createFromOptions(
          await FilesetResolver.forVisionTasks("/vision"),
          {
            baseOptions: { modelAssetPath: "/blaze_face_short_range.tflite" },
            runningMode: "VIDEO",
            minDetectionConfidence: 0.55,
          },
        ),
      );
    } catch {
      // A blocked model or unavailable graphics context is distinct from a
      // denied camera. Keep the live preview available for manual confirmation.
      return new FramingCheck();
    }
  }

  private detect(
    source: HTMLCanvasElement | HTMLVideoElement,
    detector: Detector,
  ): Framing {
    this.timestamp = Math.max(
      this.timestamp + 1,
      Math.floor(performance.now()),
    );
    const { detections } = detector.detectForVideo(source, this.timestamp);
    const width = "videoWidth" in source ? source.videoWidth : source.width;
    return detections.length === 1 &&
      (detections[0].boundingBox?.width ?? 0) > width * 0.12
      ? "ready"
      : "position";
  }

  inspect(video?: HTMLVideoElement, track?: MediaStreamTrack): Framing {
    if (
      !video ||
      video.paused ||
      video.readyState < 2 ||
      !video.videoWidth ||
      !video.videoHeight ||
      track?.readyState !== "live" ||
      !track.enabled ||
      track.muted
    )
      return "waiting";
    if (!this.detector) return "manual";
    try {
      if (!this.canvas) {
        try {
          return this.detect(video, this.detector);
        } catch {
          // Some graphics drivers reject a video texture but accept a 2D copy.
          const ctx = this.createCanvas();
          if (!ctx) throw Error("No 2D camera canvas");
          this.canvas = ctx;
          ctx.canvas.width = video.videoWidth;
          ctx.canvas.height = video.videoHeight;
        }
      }
      const { canvas } = this.canvas;
      this.canvas.drawImage(video, 0, 0, canvas.width, canvas.height);
      return this.detect(canvas, this.detector);
    } catch {
      this.close();
      return "manual";
    }
  }

  confirm() {
    if (!this.detector) this.confirmed = true;
  }

  accepted(video?: HTMLVideoElement, track?: MediaStreamTrack) {
    const status = this.inspect(video, track);
    return status === "ready" || (status === "manual" && this.confirmed);
  }

  close() {
    const detector = this.detector;
    this.detector = undefined;
    this.canvas = undefined;
    this.confirmed = false;
    try {
      detector?.close();
    } catch {
      // MediaPipe may already have lost the graphics context.
    }
  }
}
