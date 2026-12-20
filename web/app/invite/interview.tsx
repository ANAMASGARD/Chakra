"use client";
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Headphones,
  Maximize,
  Mic,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import s from "./interview.module.css";
import type { Invite } from "./page";
import {
  type Attempt,
  action,
  Devices,
  type Mode,
  type PauseReason,
  share,
  type Waivers,
} from "./session";
import { Stage } from "./stage";

const reasons: Record<PauseReason, string> = {
  screen: "Screen sharing stopped. Share your entire screen again to resume.",
  camera: "Camera disconnected. Reconnect it and check your framing.",
  face: "We lost sight of a single face. Check the lighting and your position.",
  fullscreen: "Return to fullscreen to resume.",
  hidden: "You left the interview tab. Check your devices to continue.",
  disconnect: "Connection interrupted. Rejoin to continue your interview.",
  devices: "Check your microphone and devices before resuming.",
};

function tabId() {
  const id = sessionStorage.getItem("chakra-tab") || crypto.randomUUID();
  sessionStorage.setItem("chakra-tab", id);
  return id;
}

export default function Interview({
  invite,
  resume,
}: {
  invite: Invite;
  resume?: Attempt;
}) {
  const [devices] = useState(() => new Devices());
  const [client] = useState(tabId);
  const [attempt, setAttempt] = useState(resume);
  const [phase, setPhase] = useState<
    "consent" | "devices" | "ready" | "live" | "done" | "declined"
  >(resume?.state === "finished" ? "done" : resume ? "devices" : "consent");
  const [waivers, setWaivers] = useState<Waivers | undefined>(resume?.waivers);
  const [mode, setMode] = useState<Mode>(resume?.recording ?? "none");
  const [transcript, setTranscript] = useState(false);
  const [rules, setRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState(
    resume
      ? "Resume your existing interview. Your original deadline still applies."
      : "",
  );
  const [refresh, setRefresh] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const guard = useRef(false);
  const starting = useRef(false);
  const send = useCallback(
    (kind: string, value?: number) =>
      action("events", { id: crypto.randomUUID(), client, kind, value }),
    [client],
  );
  const pause = useCallback(
    (reason: PauseReason) => {
      if (guard.current) return;
      guard.current = true;
      devices.close();
      setMessage(`${reasons[reason]} The timer continues.`);
      setPhase("devices");
      setBusy(false);
      void send(reason).catch(() =>
        setError("Reconnect to confirm the pause."),
      );
    },
    [devices, send],
  );
  useEffect(() => {
    if (resume) return;
    let alive = true;
    action<Waivers>(`setup?retry=${refresh}`)
      .then((v) => {
        if (alive) {
          setWaivers(v);
          setError("");
        }
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
    };
  }, [resume, refresh]);
  useEffect(() => {
    const leave = () => {
      devices.close();
    };
    const change = () => setFullscreen(Boolean(document.fullscreenElement));
    change();
    document.addEventListener("fullscreenchange", change);
    window.addEventListener("pagehide", leave);
    return () => {
      leave();
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("fullscreenchange", change);
    };
  }, [devices]);
  useEffect(() => {
    if (phase !== "live") return;
    let lost = 0,
      disposed = false,
      fetching = false;
    let failure = 0;
    const poll = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const state = await send("pulse");
        if (disposed) return;
        if (state.state === "finished") {
          devices.close();
          setPhase("done");
          return;
        }
        if (state.capture === "failed") {
          pause("devices");
          setError(
            "Recording failed. End this attempt or contact the recruiter.",
          );
          return;
        }
        const data = await action("current");
        if (!disposed) {
          const mic = devices.mic;
          if (mic && !mic.isMuted)
            mic.mediaStreamTrack.enabled =
              data.state === "running" && data.agentReady;
          setAttempt(data);
        }
        failure = 0;
      } catch {
        if (++failure >= 3 && !disposed) pause("disconnect");
      } finally {
        fetching = false;
      }
    };
    const safety = window.setInterval(() => {
      if (document.hidden) return pause("hidden");
      if (!waivers?.fullscreen && !document.fullscreenElement)
        return pause("fullscreen");
      if (devices.mic?.mediaStreamTrack.readyState !== "live")
        return pause("devices");
      if (!waivers?.camera) {
        if (devices.camera?.mediaStreamTrack.readyState !== "live")
          return pause("camera");
        try {
          if (devices.face()) lost = 0;
          else if (++lost >= 10) pause("face");
        } catch {
          pause("face");
        }
      }
    }, 400);
    void poll();
    const timer = setInterval(poll, 2300);
    const visibility = () => {
      if (document.hidden) pause("hidden");
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      clearInterval(safety);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [phase, devices, pause, send, waivers]);
  async function end(withdraw = false) {
    if (
      !window.confirm(
        withdraw
          ? "Withdraw consent and end this interview?"
          : "End this interview and submit your answers?",
      )
    )
      return;
    guard.current = true;
    devices.close();
    setPhase("devices");
    setBusy(true);
    try {
      await action("end", { client, withdraw });
      if (document.fullscreenElement)
        await document.exitFullscreen().catch(() => {});
      setPhase("done");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    if (!waivers || starting.current) return;
    starting.current = true;
    setBusy(true);
    setError("");
    guard.current = false;
    try {
      if (mode === "screen")
        devices.display = await share(devices.camera, () => pause("screen"));
      if (!waivers.fullscreen && !document.fullscreenElement)
        throw Error("Enter fullscreen again after the sharing prompt.");
      if (!devices.mic || (!waivers.camera && !devices.face()))
        throw Error("Check your microphone and camera again.");
      if (!attempt) {
        const a = await action("start", {
          client,
          policy: "voice-v1",
          transcript,
          rules,
          audio: mode !== "none",
          screen: mode === "screen",
          webcam: mode === "screen" && !waivers.camera,
          cameraReady: !!devices.camera,
          fullscreenReady: Boolean(document.fullscreenElement),
        });
        setAttempt({ ...a, turns: [] });
      }
      const room = await devices.connect(client, pause);
      if (room && !guard.current) {
        setAttempt((current) =>
          current
            ? { ...current, state: "joining", capture: null, agentReady: false }
            : current,
        );
        setPhase("live");
        setMessage("");
        if (attempt) void send("reconnect").catch(() => {});
      }
    } catch (e) {
      devices.close();
      setPhase("devices");
      setError(
        (e as Error).message || "Could not join. Check permissions and retry.",
      );
    } finally {
      setBusy(false);
      starting.current = false;
    }
  }
  const done = phase === "done" || phase === "declined";
  const live = phase === "live" && devices.room && attempt;
  return (
    <main data-recruiter="" className={s.shell}>
      <header className={s.header}>
        <strong>chakra</strong>
        <span>
          {invite.role} · {invite.duration} min
        </span>
      </header>
      {live && devices.room && attempt ? (
        <Stage
          room={devices.room}
          attempt={attempt}
          devices={devices}
          pause={pause}
          send={send}
          end={end}
        />
      ) : (
        <section className={s.setup}>
          {!done && (
            <ol className={s.steps}>
              {["Consent", "Devices", "Start"].map((v, i) => (
                <li
                  key={v}
                  data-active={
                    i <= ["consent", "devices", "ready"].indexOf(phase)
                  }
                >
                  {i + 1} · {v}
                </li>
              ))}
            </ol>
          )}
          {error && !done && (
            <p className={s.alert} role="alert">
              {error}
            </p>
          )}
          {message && !done && <output className={s.notice}>{message}</output>}
          {phase === "consent" && (
            <>
              <h1>Meet your AI interviewer</h1>
              <p>
                Chakra will ask technical questions about {invite.role}. You
                have {invite.duration} minutes once you and the interviewer are
                ready.
              </p>
              <p>
                LiveKit carries your call. Gnani converts speech to text and
                back. OpenAI helps ask questions and assess answers. Your
                recruiter reviews the evidence and makes the decision.
              </p>
              <fieldset>
                <legend>What can your recruiter review?</legend>
                {(
                  [
                    ["none", "Transcript only", "No audio or video is saved."],
                    [
                      "audio",
                      "Transcript and audio",
                      "Save both voices for replay.",
                    ],
                    [
                      "screen",
                      waivers?.camera
                        ? "Screen and both voices"
                        : "Screen, webcam and both voices",
                      waivers?.camera
                        ? "Record your entire shared display."
                        : "Record your entire display with a webcam inset.",
                    ],
                  ] as const
                ).map(([value, title, sub]) => (
                  <label key={value} className={s.choice}>
                    <input
                      type="radio"
                      name="mode"
                      checked={mode === value}
                      onChange={() => {
                        setMode(value);
                        setTranscript(false);
                      }}
                    />
                    <span>
                      <b>{title}</b>
                      <small>{sub}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              <small>
                Recordings expire 30 days after the interview. Transcripts and
                reports expire 30 days after archive. You can withdraw during
                the call to stop capture. Previously saved evidence follows
                these retention periods.
              </small>
              <label>
                <input
                  type="checkbox"
                  checked={transcript}
                  onChange={(e) => setTranscript(e.target.checked)}
                />{" "}
                I agree to AI interviewing, transcription and the recording
                option selected above.
              </label>
              <div className={s.actions}>
                <Button variant="ghost" onClick={() => setPhase("declined")}>
                  Decline
                </Button>
                {!waivers && error ? (
                  <Button onClick={() => setRefresh(refresh + 1)}>Retry</Button>
                ) : (
                  <ShineButton
                    disabled={!transcript || !waivers}
                    onClick={() => {
                      history.replaceState(null, "", location.pathname);
                      setPhase("devices");
                    }}
                  >
                    Check devices <ArrowRight />
                  </ShineButton>
                )}
              </div>
            </>
          )}
          {phase === "devices" && waivers && (
            <DeviceCheck
              devices={devices}
              waivers={waivers}
              fullscreen={fullscreen}
              next={() => {
                setError("");
                setPhase("ready");
              }}
            />
          )}
          {phase === "ready" && (
            <>
              <ShieldCheck />
              <h1>{attempt ? "Ready to resume?" : "Before you start"}</h1>
              <p>
                Work independently. Stay in this tab and use only resources the
                interviewer allows. Speak naturally, interrupt or ask to repeat
                at any time.
              </p>
              <p>
                Leaving the tab or losing a required device pauses the
                conversation. The clock continues. Device and visibility events
                are shown to your recruiter separately from scores.
              </p>
              <p>
                {mode === "screen"
                  ? "Close sensitive windows and notifications. Choose Entire Screen when prompted. Sharing stops if you pause."
                  : mode === "audio"
                    ? "Both voices will be recorded."
                    : "Only a transcript will be saved."}
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={rules}
                  onChange={(e) => setRules(e.target.checked)}
                />{" "}
                I understand the interview rules.
              </label>
              {!waivers?.fullscreen && !fullscreen && (
                <FullScreen setError={setError} />
              )}
              <div className={s.actions}>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    devices.close();
                    setPhase("devices");
                  }}
                >
                  Back
                </Button>
                <ShineButton
                  disabled={
                    busy || !rules || (!waivers?.fullscreen && !fullscreen)
                  }
                  onClick={() => void start()}
                >
                  {busy
                    ? "Connecting…"
                    : attempt
                      ? "Resume interview"
                      : "Start interview"}
                  <ArrowRight />
                </ShineButton>
              </div>
            </>
          )}
          {!done && attempt && (
            <Button variant="ghost" disabled={busy} onClick={() => void end()}>
              End interview
            </Button>
          )}
          {done && (
            <>
              <CheckCircle2 />
              <h1>
                {phase === "done"
                  ? "Interview ended"
                  : "You’ve declined the interview"}
              </h1>
              <p>
                {phase === "done"
                  ? "Your session is closed. You can close this tab."
                  : "Your devices stayed off. You can contact the recruiter to discuss alternatives."}
              </p>
            </>
          )}
        </section>
      )}
    </main>
  );
}

function FullScreen({ setError }: { setError: (v: string) => void }) {
  return (
    <Button
      variant="outline"
      onClick={async () => {
        try {
          await document.documentElement.requestFullscreen();
          setError("");
        } catch {
          setError(
            "Fullscreen unavailable. Try a desktop browser or request an accommodation.",
          );
        }
      }}
    >
      <Maximize /> Enter fullscreen
    </Button>
  );
}

function DeviceCheck({
  devices,
  waivers,
  fullscreen,
  next,
}: {
  devices: Devices;
  waivers: Waivers;
  fullscreen: boolean;
  next: () => void;
}) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState(""),
    [camera, setCamera] = useState("");
  const [enabled, setEnabled] = useState(false),
    [loading, setLoading] = useState(false);
  const [level, setLevel] = useState(0),
    [sound, setSound] = useState(false),
    [face, setFace] = useState(false);
  const [heard, setHeard] = useState(false),
    [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  async function connect(audioId = mic, videoId = camera) {
    setLoading(true);
    setError("");
    setSound(false);
    setFace(false);
    setEnabled(false);
    try {
      await devices.open(!waivers.camera, videoId, audioId);
      setInputs(await navigator.mediaDevices.enumerateDevices());
      setEnabled(true);
    } catch {
      devices.close();
      setError(
        "Check device permissions in your browser, close other camera apps and try again. If checks are unavailable, ask your recruiter for an exception.",
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (!enabled) return;
    if (video.current && devices.camera) devices.camera.attach(video.current);
    let good = 0;
    const timer = setInterval(() => {
      const value = devices.level();
      setLevel(value);
      if (value > 0.05 && value < 0.97) setSound(true);
      try {
        good = devices.face() ? good + 1 : 0;
        setFace(good >= 4);
      } catch {
        setError("Camera check failed. Retry or ask for an accommodation.");
        setFace(false);
      }
    }, 130);
    return () => {
      clearInterval(timer);
      devices.camera?.detach();
    };
  }, [devices, enabled]);
  return (
    <>
      <h1>Check your devices</h1>
      <p>
        Tests stay on this device.{" "}
        {waivers.camera
          ? "The camera requirement is waived."
          : "Keep one face visible in good light. Chakra checks framing locally without identifying you."}
      </p>
      {!waivers.fullscreen && !fullscreen ? (
        <FullScreen setError={setError} />
      ) : (
        <Button
          variant="outline"
          disabled={loading}
          onClick={() => void connect()}
        >
          {loading
            ? "Checking…"
            : enabled
              ? "Retry device check"
              : waivers.camera
                ? "Enable microphone"
                : "Enable camera and microphone"}
        </Button>
      )}
      {error && (
        <p role="alert" className={s.alert}>
          {error}
        </p>
      )}
      {enabled && (
        <>
          {!waivers.camera && (
            <>
              <video
                ref={video}
                className={s.preview}
                autoPlay
                muted
                playsInline
              />
              <p>
                <Camera />
                {face ? "Framing looks good" : "Center one face in the frame"}
              </p>
            </>
          )}
          {(["audioinput", "videoinput"] as const)
            .filter((kind) => kind === "audioinput" || !waivers.camera)
            .map((kind) => (
              <label key={kind}>
                {kind === "audioinput" ? "Microphone" : "Camera"}
                <select
                  disabled={loading}
                  value={kind === "audioinput" ? mic : camera}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (kind === "audioinput") {
                      setMic(id);
                      void connect(id, camera);
                    } else {
                      setCamera(id);
                      void connect(mic, id);
                    }
                  }}
                >
                  <option value="">System default</option>
                  {inputs
                    .filter((d) => d.kind === kind && d.deviceId !== "default")
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || d.kind}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          <p>
            <Mic />
            {level > 0.97
              ? "Move back slightly to avoid clipping."
              : sound
                ? "Microphone detected. Find a quiet space."
                : "Say “I’m ready to begin” at a normal volume."}
          </p>
          <meter min={0} max={1} value={level} aria-label="Microphone level" />
          <Button
            variant="outline"
            onClick={() => {
              const audio = new AudioContext();
              const tone = audio.createOscillator();
              const gain = audio.createGain();
              gain.gain.value = 0.06;
              tone.connect(gain).connect(audio.destination);
              tone.start();
              tone.stop(audio.currentTime + 0.35);
              tone.onended = () => void audio.close();
            }}
          >
            <Headphones /> Test speaker
          </Button>
          <label>
            <input
              type="checkbox"
              checked={heard}
              onChange={(e) => setHeard(e.target.checked)}
            />{" "}
            I can hear the test sound.
          </label>
        </>
      )}
      <small>
        Need an accommodation? Ask the recruiter to waive camera or fullscreen
        checks, then reopen your invitation.
      </small>
      <ShineButton
        disabled={
          !enabled ||
          !heard ||
          !face ||
          !sound ||
          (!waivers.fullscreen && !fullscreen)
        }
        onClick={next}
      >
        Continue <ArrowRight />
      </ShineButton>
    </>
  );
}
