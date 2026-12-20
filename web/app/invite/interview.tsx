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
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChakraLogo } from "@/components/chakra-logo";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import { request } from "../dashboard/api";
import { mergeTurns } from "./captions";
import type { Framing } from "./framing";
import s from "./interview.module.css";
import type { Invite } from "./page";
import { displayActive } from "./screen";
import { ScreenCheck } from "./screen-check";
import {
  type Attempt,
  action,
  Devices,
  type Interviewer,
  type Mode,
  type PauseReason,
  voiceOnlyKey,
  type Waivers,
} from "./session";
import { Stage } from "./stage";

const reasons: Record<PauseReason, string> = {
  pause: "Check your devices to resume the interview.",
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
  onRecover,
}: {
  invite: Invite;
  resume?: Attempt;
  onRecover: (attempt: Attempt) => void;
}) {
  const [devices] = useState(() => new Devices());
  const [client] = useState(tabId);
  const [attempt, setAttempt] = useState(resume);
  const cursor = useRef(resume?.turns.at(-1)?.id ?? "");
  const endKey = `chakra-end-${attempt?.id}`;
  const [phase, setPhase] = useState<
    | "consent"
    | "devices"
    | "ready"
    | "live"
    | "paused"
    | "ending"
    | "saving"
    | "done"
    | "declined"
  >(() => {
    if (!resume) return "consent";
    if (resume.state === "finished") return "done";
    const prior = sessionStorage.getItem(endKey);
    if (prior === "withdraw") return "ending";
    if (resume.state === "finalizing") return "saving";
    return prior ? "ending" : "devices";
  });
  const [waivers, setWaivers] = useState<Waivers | undefined>(resume?.waivers);
  const [mode, setMode] = useState<Mode>(resume?.recording ?? "none");
  const [screen, setScreen] = useState<"select" | "preview" | "confirmed">(
    "select",
  );
  const screenSetup =
    mode === "screen" && (phase === "devices" || phase === "ready");
  const needsScreen = screenSetup && screen !== "confirmed";
  const [transcript, setTranscript] = useState(false);
  const [interviewer, setInterviewer] = useState<Interviewer>("mateo");
  const [avatar, setAvatar] = useState(false);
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
    (kind: string, value?: number, speaker?: string) =>
      action("events", {
        id: crypto.randomUUID(),
        client,
        kind,
        value,
        speaker,
        after: kind === "pulse" ? cursor.current : undefined,
      }),
    [client],
  );
  const pause = useCallback(
    (reason: PauseReason) => {
      if (guard.current) return;
      guard.current = true;
      const joined = Boolean(devices.room);
      devices.close();
      setScreen("select");
      setMessage(`${reasons[reason]} The timer continues.`);
      setPhase(reason === "pause" ? "paused" : "devices");
      if (!joined) return;
      setBusy(true);
      void send(reason)
        .then((data) => {
          setAttempt((a) => a && { ...a, ...data });
          if (data.state === "finished") setPhase("done");
          if (data.state === "finalizing") setPhase("saving");
        })
        .catch(() => {
          setError("Reconnect to confirm the pause.");
          setPhase("devices");
        })
        .finally(() => setBusy(false));
    },
    [devices, send],
  );
  function lostScreen() {
    if (devices.room || starting.current) return pause("screen");
    devices.closeDisplay();
    setScreen("select");
    setError("Screen sharing stopped. Share your display again to continue.");
  }
  useEffect(() => {
    if (resume) return;
    let alive = true;
    action<{ attempt: Attempt | null }>("recover", { client })
      .then(async (result) => {
        if (!alive) return;
        if (result.attempt) {
          history.replaceState(null, "", location.pathname);
          onRecover(result.attempt);
          return;
        }
        const v = await action<Waivers>(`setup?retry=${refresh}`);
        if (alive) {
          setWaivers(v);
          setError("");
        }
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
    };
  }, [resume, refresh, client, onRecover]);
  useEffect(() => {
    const leave = () => {
      devices.close();
      setScreen("select");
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
    let missingDisplay = 0;
    let timer: number;
    const poll = async () => {
      if (fetching) return;
      fetching = true;
      let delay = 1000;
      try {
        const data = await send("pulse");
        if (disposed || guard.current) return;
        if (data.state === "finished" || data.state === "finalizing") {
          guard.current = true;
          devices.close();
          setAttempt(data);
          setPhase(data.state === "finished" ? "done" : "saving");
          return;
        }
        if (data.capture === "failed") {
          pause("devices");
          setError(
            "Recording failed. End this attempt or contact the recruiter.",
          );
          return;
        }

        const mic = devices.mic;
        if (mic && !mic.isMuted)
          mic.mediaStreamTrack.enabled =
            data.state === "running" &&
            data.agentReady &&
            (!devices.voiceOnlyRequested ||
              (data.output === "voice" && !data.avatarAllowed));
        cursor.current = data.turns.at(-1)?.id ?? cursor.current;
        setAttempt((prev) => ({
          ...data,
          turns: mergeTurns(prev?.turns ?? [], data.turns),
        }));
        // Room messages carry live captions. HTTP only repairs gaps and
        // renews liveness. Poll faster while negotiating a new audio route.
        delay = data.state === "running" && data.agentReady ? 5000 : 850;
        failure = 0;
      } catch {
        if (++failure >= 3 && !disposed) pause("disconnect");
      } finally {
        fetching = false;
        if (!disposed && !guard.current) timer = window.setTimeout(poll, delay);
      }
    };
    const safety = window.setInterval(() => {
      if (document.hidden) return pause("hidden");
      if (!waivers?.fullscreen && !document.fullscreenElement)
        return pause("fullscreen");
      if (mode === "screen" && !displayActive(devices.display)) {
        if (++missingDisplay >= 5) return pause("screen");
      } else missingDisplay = 0;
      if (devices.mic?.mediaStreamTrack.readyState !== "live")
        return pause("devices");
      if (!waivers?.camera) {
        if (devices.camera?.mediaStreamTrack.readyState !== "live")
          return pause("camera");
        if (devices.face()) lost = 0;
        else if (++lost >= 10) pause("face");
      }
    }, 400);
    void poll();

    const visibility = () => {
      if (document.hidden) pause("hidden");
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      clearInterval(safety);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [phase, devices, pause, send, waivers, mode]);
  const ending = phase === "ending" || phase === "saving";
  const active = phase !== "done" && !ending;
  const finish = useCallback(() => {
    guard.current = true;
    devices.close();
    setError("");
    setPhase("ending");
    if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
  }, [devices]);
  useEffect(() => {
    if (!attempt?.deadline || !active) return;
    const ms = Date.parse(attempt.deadline) - Date.parse(attempt.serverTime);
    const timer = setTimeout(finish, Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [attempt?.deadline, attempt?.serverTime, active, finish]);
  async function end(withdraw = false) {
    if (
      !window.confirm(
        withdraw
          ? "Withdraw consent and end this interview?"
          : "End this interview and submit your answers?",
      )
    )
      return;
    sessionStorage.setItem(endKey, withdraw ? "withdraw" : "end");
    finish();
  }
  // Reloads resume the same stop request or read its outcome. Never rejoin
  // media while the worker is saving or the network is down.
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    if (!ending || !checking) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 22000);
    let timer: number;
    let disposed = false;
    const check = async () => {
      try {
        const data = await request<Attempt>(
          phase === "saving"
            ? "public/attempts/current?statusOnly=true"
            : "public/attempts/end",
          phase === "saving"
            ? undefined
            : {
                client,
                withdraw: sessionStorage.getItem(endKey) === "withdraw",
              },
          undefined,
          controller.signal,
        );
        if (disposed) return;
        if (
          data.id !== attempt?.id ||
          !["finalizing", "finished"].includes(data.state)
        )
          throw Error("Interview status unavailable.");
        if (data.state === "finalizing") {
          if (phase === "saving") timer = window.setTimeout(check, 1000);
          else setPhase("saving");
          return;
        }
        sessionStorage.removeItem(endKey);
        setAttempt(data);
        setBusy(false);
        setPhase("done");
      } catch {
        if (!disposed) {
          setChecking(false);
          setBusy(false);
          setError(
            "Could not confirm the final interview status. Please reconnect and retry.",
          );
        }
      }
    };
    setBusy(true);
    setError("");
    void check();
    return () => {
      disposed = true;
      clearTimeout(timeout);
      clearTimeout(timer);
      controller.abort();
    };
  }, [ending, phase, client, endKey, checking, attempt?.id]);
  async function start() {
    if (!waivers || starting.current) return;
    if (mode === "screen" && !displayActive(devices.display)) {
      if (devices.display?.readyState === "live") setScreen("preview");
      else lostScreen();
      return;
    }
    if (!waivers.fullscreen && !document.fullscreenElement) {
      setFullscreen(false);
      return;
    }
    if (
      devices.mic?.mediaStreamTrack.readyState !== "live" ||
      (!waivers.camera && !devices.face())
    ) {
      devices.closeInputs();
      setPhase("devices");
      setError("Check your microphone and camera again.");
      return;
    }
    starting.current = true;
    setBusy(true);
    setError("");
    guard.current = false;
    try {
      if (!attempt) {
        const a = await action("start", {
          client,
          policy: "voice-v2",
          interviewer,
          avatar,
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
      if (attempt && sessionStorage.getItem(voiceOnlyKey(attempt.id))) {
        await send("voice_only");
        sessionStorage.removeItem(voiceOnlyKey(attempt.id));
      }
      if (guard.current) return;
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
      if (guard.current) return;
      devices.close();
      setScreen("select");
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
  const steps =
    mode === "screen"
      ? ["Consent", "Screen", "Devices", "Start"]
      : ["Consent", "Devices", "Start"];
  const current = needsScreen
    ? "Screen"
    : phase === "consent"
      ? "Consent"
      : phase === "devices"
        ? "Devices"
        : "Start";
  if (attempt && (phase === "paused" || (phase === "live" && devices.room))) {
    return (
      <Stage
        room={devices.room}
        attempt={attempt}
        devices={devices}
        pause={pause}
        send={send}
        end={end}
        busy={busy}
        resume={() => setPhase("devices")}
      />
    );
  }
  return (
    <main data-recruiter="" className={s.shell}>
      <header className={s.header}>
        <ChakraLogo className={s.logo} />
        <span>
          {invite.role} · {invite.duration} min
        </span>
      </header>
      <section className={s.setup}>
        {!done && !ending && (
          <ol className={s.steps}>
            {steps.map((v, i) => (
              <li
                key={v}
                aria-current={v === current ? "step" : undefined}
                data-active={i <= steps.indexOf(current)}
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
        {message && !done && !ending && (
          <output className={s.notice}>{message}</output>
        )}
        {ending && (
          <>
            <h1>
              {phase === "saving"
                ? "Saving your final answer…"
                : sessionStorage.getItem(endKey) === "withdraw"
                  ? "Withdrawing consent"
                  : "Ending interview"}
            </h1>
            <output>
              Your devices are off.{" "}
              {busy
                ? "Waiting for confirmation…"
                : "Reconnect and retry to confirm your request."}
            </output>
            {!busy && (
              <ShineButton onClick={() => setChecking(true)}>
                Retry request
              </ShineButton>
            )}
          </>
        )}
        {screenSetup && (
          <ScreenCheck
            track={devices.display}
            confirmed={screen === "confirmed"}
            busy={busy}
            select={(track) => {
              devices.closeDisplay();
              devices.display = track;
              if (track) track.onended = lostScreen;
              setError("");
              setScreen(track ? "preview" : "select");
            }}
            confirm={(ok) => setScreen(ok ? "confirmed" : "preview")}
            back={
              attempt
                ? undefined
                : () => {
                    devices.close();
                    setScreen("select");
                    setTranscript(false);
                    setRules(false);
                    setError("");
                    setPhase("consent");
                  }
            }
          />
        )}
        {phase === "consent" && (
          <>
            <h1>Meet your AI interviewer</h1>
            <p>
              Chakra will ask technical questions about {invite.role}. You have{" "}
              {invite.duration} minutes once you and the interviewer are ready.
              Speak in English or Hindi and switch at any time.
            </p>
            <fieldset>
              <legend>Choose your interviewer</legend>
              <div className={s.profiles}>
                {(
                  [
                    ["mateo", "Mateo", "Avinash"],
                    ["zahra", "Zahra", "Shivani"],
                  ] as const
                ).map(([id, name, voice]) => (
                  <label key={id}>
                    <input
                      type="radio"
                      name="interviewer"
                      checked={interviewer === id}
                      onChange={() => setInterviewer(id)}
                    />
                    <Image
                      src={`/interviewers/${id}.jpg`}
                      alt=""
                      width={72}
                      height={72}
                    />
                    <span>
                      <strong>{name}</strong>
                      <small>{voice} voice</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className={s.choice}>
              <input
                type="checkbox"
                checked={avatar}
                onChange={(e) => setAvatar(e.target.checked)}
              />
              <span>
                <b>Show a video avatar</b>
                <small>
                  I agree to let Simli animate Chakra AI using its spoken
                  questions
                  {invite.mode === "personalized"
                    ? ", which may mention my projects and experience"
                    : ""}
                  . Leave this off to use the voice orb.
                </small>
              </span>
            </label>
            <p>
              LiveKit carries your call. Gnani converts speech to text and back.
              OpenAI helps ask questions and assess answers. Your recruiter
              reviews the evidence and makes the decision.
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
              If you choose recording, your recruiter can play and download it.
              Chakra deletes recordings after 30 days. Downloaded copies may
              remain with your recruiter. Transcripts and reports expire 30 days
              after archive. You can withdraw during the call to stop capture.
            </small>
            <label>
              <input
                type="checkbox"
                checked={transcript}
                onChange={(e) => setTranscript(e.target.checked)}
              />{" "}
              I agree to AI interviewing, transcription and the recording option
              selected above.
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
                  {mode === "screen"
                    ? "Continue to screen sharing"
                    : "Check devices"}{" "}
                  <ArrowRight />
                </ShineButton>
              )}
            </div>
          </>
        )}
        {phase === "devices" && waivers && (
          <div hidden={needsScreen} className={s.deviceCheck}>
            <DeviceCheck
              devices={devices}
              waivers={waivers}
              needsFullscreen={
                mode !== "screen" && !waivers.fullscreen && !fullscreen
              }
              next={() => {
                setError("");
                setPhase("ready");
              }}
            />
          </div>
        )}
        {phase === "ready" && !needsScreen && (
          <>
            <ShieldCheck />
            <h1>{attempt ? "Ready to resume?" : "Before you start"}</h1>
            <p>
              Work independently. Stay in this tab and use only resources the
              interviewer allows. Speak naturally, interrupt or ask to repeat at
              any time.
            </p>
            <p>
              Leaving the tab or losing a required device pauses the
              conversation. The clock continues. Device and visibility events
              are shown to your recruiter separately from scores.
            </p>
            <p>
              {mode === "screen"
                ? "Your entire display is shared. Recording starts when you join. Pausing stops screen sharing."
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
                  devices.closeInputs();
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
        {!done && !ending && attempt && (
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
                ? attempt?.reason?.startsWith("persistence_")
                  ? "Your interview has ended. We couldn’t confirm every answer was saved. Please contact your recruiter."
                  : "Your session is closed. You can close this tab."
                : "Your devices stayed off. You can contact the recruiter to discuss alternatives."}
            </p>
          </>
        )}
      </section>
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
  needsFullscreen,
  next,
}: {
  devices: Devices;
  waivers: Waivers;
  needsFullscreen: boolean;
  next: () => void;
}) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState(""),
    [camera, setCamera] = useState("");
  const [enabled, setEnabled] = useState(false),
    [loading, setLoading] = useState(false);
  const [level, setLevel] = useState(0);
  const [sound, setSound] = useState(false);
  const [framing, setFraming] = useState<Framing>("waiting");
  const [confirmed, setConfirmed] = useState(false);
  const cameraReady =
    waivers.camera ||
    framing === "ready" ||
    (framing === "manual" && confirmed);
  const [heard, setHeard] = useState(false),
    [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const remaining = [
    needsFullscreen && "enter fullscreen",
    !cameraReady &&
      (framing === "manual"
        ? "confirm the camera preview"
        : "check your framing"),
    !sound && "say a few words",
    !heard && "confirm you heard the test sound",
  ].filter(Boolean);
  async function connect(audioId = mic, videoId = camera) {
    if (loading) return;
    setLoading(true);
    setError("");
    setSound(false);
    setFraming("waiting");
    setConfirmed(false);
    setEnabled(false);
    try {
      await devices.open(!waivers.camera, videoId, audioId);
      if (!devices.mic) return;
      setEnabled(true);
      setInputs(
        await navigator.mediaDevices.enumerateDevices().catch(() => []),
      );
    } catch (cause) {
      devices.closeInputs();
      const name = cause instanceof Error ? cause.name : "";
      if (name === "NotAllowedError")
        setError(
          "Allow device access in the browser’s site settings, then try again.",
        );
      else if (name === "NotFoundError")
        setError("Connect the required devices and try again.");
      else
        setError(
          "Couldn’t open your devices. Close other apps using them and try again.",
        );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (!enabled) return;
    const camera = devices.camera;
    const element = video.current;
    if (element && camera) camera.attach(element);
    let good = 0;
    const timer = setInterval(() => {
      const value = devices.level();
      setLevel(value);
      if (devices.mic?.mediaStreamTrack.readyState !== "live") {
        setSound(false);
        setError(
          "Microphone disconnected. Reconnect it and retry the device check.",
        );
      } else if (value > 0.05 && value < 0.97) setSound(true);
      if (!camera) return;
      const status =
        devices.framing?.inspect(devices.frame, camera.mediaStreamTrack) ??
        "waiting";
      good = status === "ready" ? good + 1 : 0;
      setFraming(status === "ready" && good < 4 ? "waiting" : status);
      if (status !== "manual") setConfirmed(false);
    }, 130);
    return () => {
      clearInterval(timer);
      if (element) camera?.detach(element);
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
      {needsFullscreen ? (
        <FullScreen setError={setError} />
      ) : (
        <Button
          variant="outline"
          disabled={loading}
          onClick={() => void connect()}
        >
          {loading
            ? "Waiting for device access…"
            : enabled
              ? "Retry device check"
              : waivers.camera
                ? "Enable microphone"
                : "Enable camera and microphone"}
        </Button>
      )}
      {loading && (
        <output className={s.notice}>
          Accept the browser permission prompts when you’re ready. The checks
          will start automatically.
        </output>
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
              <p aria-live="polite">
                <Camera />
                {framing === "ready"
                  ? "Framing looks good"
                  : framing === "manual"
                    ? "Camera connected. Automatic framing is unavailable in this browser."
                    : framing === "waiting"
                      ? "Checking camera frames…"
                      : "Center one face in the frame"}
              </p>
              {framing === "manual" && (
                <label className={s.choice}>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  I can see my face clearly in the live preview.
                </label>
              )}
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
      {enabled && remaining.length > 0 && (
        <output className={s.notice}>
          To continue, {remaining.join(", ")}.
        </output>
      )}
      <ShineButton
        disabled={!enabled || loading || remaining.length > 0}
        onClick={() => {
          if (framing === "manual" && confirmed) devices.framing?.confirm();
          next();
        }}
      >
        Continue <ArrowRight />
      </ShineButton>
    </>
  );
}
