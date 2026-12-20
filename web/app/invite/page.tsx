"use client";
import { ArrowRight, Clock3, ShieldCheck } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { ChakraLogo } from "@/components/chakra-logo";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { request } from "../dashboard/api";
import type { Attempt } from "./session";

const Interview = dynamic(() => import("./interview"), {
  ssr: false,
  loading: () => <output>Preparing interview…</output>,
});
export type Invite = {
  role: string;
  mode: "personalized" | "general";
  duration: number;
};
export default function InvitePage() {
  const [resume, setResume] = useState<Attempt>();
  const [verified, setVerified] = useState<Invite>();
  const [token, setToken] = useState("");
  useEffect(() => {
    const read = () => {
      if (window.location.hash) {
        setToken(window.location.hash.slice(1));
        return;
      }
      request<Attempt>("public/attempts/current")
        .then(setResume)
        .catch(() => setToken("missing"));
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const details = resume ?? verified;
  if (details)
    return (
      <Interview
        key={resume?.id ?? "setup"}
        invite={details}
        resume={resume}
        onRecover={setResume}
      />
    );
  return (
    <main
      className="min-h-dvh grid place-content-center p-4 bg-gradient-to-b from-[#ffbf8e] via-[#c9d7ff] to-white"
      data-recruiter=""
    >
      <section className="rounded-[2rem] bg-card border p-6 sm:p-10 shadow-lg max-w-md w-[calc(100vw-2rem)] grid gap-6">
        <ChakraLogo className="w-36" />
        {token && (
          <Registration key={token} token={token} onVerified={setVerified} />
        )}
      </section>
    </main>
  );
}

function Registration({
  token,
  onVerified,
}: {
  token: string;
  onVerified: (value: Invite) => void;
}) {
  const [invite, setInvite] = useState<Invite>();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");

  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [timer, setTimer] = useState(0);
  useEffect(() => {
    if (!timer) return;
    const id = setTimeout(() => setTimer(timer - 1), 1000);
    return () => clearTimeout(id);
  }, [timer]);
  useEffect(() => {
    if (token === "missing") {
      setError("Open the full invitation link from your recruiter.");
      setBusy(false);
      return;
    }
    Promise.all([
      request<Invite>("public/resolve", { token }),
      request<{ registered: boolean }>("public/registration", { token }),
    ])
      .then(([details, state]) => {
        setInvite(details);
        if (state.registered) onVerified(details);
      })
      .catch(() =>
        setError(
          "This invitation is unavailable. Check the link or contact your recruiter.",
        ),
      )
      .finally(() => setBusy(false));
  }, [token, onVerified]);
  async function submit(resend = false) {
    setBusy(true);
    setError("");
    try {
      if (!challenge || resend) {
        const result = await request<{ challenge: string }>(
          "public/request",
          invite?.mode === "general" ? { token, name, email } : { token },
        );
        setChallenge(result.challenge);
        setCode("");
        setTimer(60);
      } else {
        await request("public/verify", { token, challenge, code });
        if (invite) onVerified(invite);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!invite)
    return <output>{busy ? "Checking your invitation…" : error}</output>;
  return (
    <>
      <div className="rounded-2xl bg-gradient-to-br from-blue-100 to-violet-50 p-5 text-slate-900">
        <span className="flex gap-1.5 items-center text-sm">
          <Clock3 size={16} />
          {invite.duration} min · AI voice interview
        </span>
        <h1 className="text-3xl font-semibold tracking-tight mt-2 wrap-anywhere">
          {invite.role}
        </h1>
      </div>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 className="text-xl tracking-tight font-semibold">
          {challenge ? "Check your email" : "Verify your email"}
        </h2>
        {challenge ? (
          <>
            <label htmlFor="code" className="text-sm">
              Enter the six-digit code sent to your email. It expires in 10
              minutes.
            </label>
            <Input
              id="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="h-14 text-center tracking-[.55em] md:text-xl"
            />
          </>
        ) : invite.mode === "general" ? (
          <>
            <label htmlFor="name">
              Full name
              <Input
                className="mt-2 h-11"
                required
                type="text"
                id="name"
                maxLength={120}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label htmlFor="email">
              Email address
              <Input
                type="email"
                required
                id="email"
                autoComplete="email"
                className="mt-2 h-11"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          </>
        ) : (
          <p>
            We’ll send a one-time code to the email address your recruiter
            provided.
          </p>
        )}
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <ShineButton type="submit" disabled={busy}>
          {busy ? "Please wait…" : challenge ? "Verify code" : "Send code"}
          <ArrowRight />
        </ShineButton>
        {challenge && (
          <div className="flex justify-between">
            <Button
              variant="ghost"
              disabled={busy || timer > 0}
              onClick={() => submit(true)}
              type="button"
            >
              {timer ? `Resend in ${timer}s` : "Resend code"}
            </Button>
            {invite.mode === "general" && (
              <Button
                type="button"
                variant="link"
                onClick={() => {
                  setChallenge("");
                  setError("");
                }}
              >
                Change email
              </Button>
            )}
          </div>
        )}
      </form>
      <p className="flex gap-2 items-start text-sm text-muted-foreground">
        <ShieldCheck size={18} className="shrink-0" />
        Registration does not start a recording or turn on your microphone.
      </p>
    </>
  );
}
