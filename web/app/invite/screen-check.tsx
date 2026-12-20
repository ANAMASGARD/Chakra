import { ArrowRight, MonitorUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import s from "./interview.module.css";
import { chooseMonitor, displayActive, hasScreenContent } from "./screen";

type Preview = "waiting" | "blank" | "visible" | "manual";

export function ScreenCheck({
  track,
  confirmed,
  busy,
  select,
  confirm,
  back,
}: {
  track?: MediaStreamTrack;
  confirmed: boolean;
  busy: boolean;
  select: (track?: MediaStreamTrack) => void;
  confirm: (ok: boolean) => void;
  back?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview>("waiting");
  const video = useRef<HTMLVideoElement>(null);
  const request = useRef(0);
  // Discard late picker responses after navigation or the interview deadline.
  useEffect(() => {
    const release = () => {
      request.current++;
      setPending(false);
    };
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, []);

  async function choose() {
    const id = ++request.current;
    select();
    setPreview("waiting");
    setPending(true);
    setError("");
    try {
      const selection = await chooseMonitor();
      if (id !== request.current) return selection.stop();
      select(selection);
    } catch (cause) {
      if (id === request.current) setError((cause as Error).message);
    } finally {
      if (id === request.current) setPending(false);
    }
  }

  useEffect(() => {
    const element = video.current;
    if (!track || !element) return;
    element.srcObject = new MediaStream([track]);
    const canvas = document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 27;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    let missingSince = performance.now();
    const timer = window.setInterval(() => {
      if (
        displayActive(track) &&
        !element.paused &&
        element.readyState >= 2 &&
        element.videoWidth
      ) {
        try {
          if (!context) return setPreview("manual");
          context.drawImage(element, 0, 0, canvas.width, canvas.height);
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          if (hasScreenContent(frame.data)) {
            missingSince = performance.now();
            return setPreview("visible");
          }
        } catch {
          // Some privacy settings prevent canvas readback of a visible stream.
          return setPreview("manual");
        }
      }
      setPreview(performance.now() - missingSince > 3000 ? "blank" : "waiting");
    }, 300);
    return () => {
      window.clearInterval(timer);
      element.srcObject = null;
    };
  }, [track]);

  useEffect(() => {
    if (!busy && confirmed && preview === "blank") confirm(false);
  }, [busy, confirmed, preview, confirm]);

  // Keep a video sink attached until the room publishes the track. Chromium
  // can mute an unconsumed display while the candidate checks their devices.
  const player = (
    <video
      ref={video}
      muted
      playsInline
      autoPlay
      className={s.display}
      aria-label="Local screen preview"
    />
  );
  return (
    <>
      {!confirmed && (
        <h1>{track ? "Check your screen" : "Share your entire screen"}</h1>
      )}
      {track && (
        <div className={confirmed ? s.sharing : undefined}>
          {player}
          {confirmed && (
            <>
              <span>Entire screen shared</span>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void choose()}
              >
                Change
              </Button>
            </>
          )}
        </div>
      )}
      {!confirmed && (
        <>
          {track ? (
            <output className={preview === "blank" ? s.alert : s.notice}>
              {preview === "waiting"
                ? "Waiting for your display…"
                : preview === "blank"
                  ? "The screen feed looks blank. Choose your display again. On Linux, try a browser running in native Wayland mode."
                  : "Confirm that you can see this interview in the preview. A repeated image is normal."}
            </output>
          ) : (
            <>
              <p>
                Close private windows and silence notifications. This check
                stays on your device. Recording starts when you join.
              </p>
              <p>
                Choose <b>Entire Screen</b>, click the display tile and select{" "}
                <b>Share</b>. On Linux, the thumbnail may be black. If another
                prompt opens, select the monitor showing Chakra.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className={s.alert}>
              {error}
            </p>
          )}
          <div className={s.actions}>
            {back && (
              <Button variant="ghost" disabled={busy || pending} onClick={back}>
                Change recording
              </Button>
            )}
            {track ? (
              <>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void choose()}
                >
                  Choose another screen
                </Button>
                <ShineButton
                  disabled={
                    busy || (preview !== "visible" && preview !== "manual")
                  }
                  onClick={() => {
                    if (!displayActive(track)) return setPreview("waiting");
                    confirm(true);
                  }}
                >
                  I see Chakra <ArrowRight />
                </ShineButton>
              </>
            ) : (
              <ShineButton
                disabled={busy || pending}
                onClick={() => void choose()}
              >
                <MonitorUp />{" "}
                {pending ? "Waiting for selection…" : "Share entire screen"}
              </ShineButton>
            )}
          </div>
        </>
      )}
    </>
  );
}
