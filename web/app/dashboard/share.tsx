import {
  Check,
  Copy,
  Link2,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  Send,
} from "lucide-react";
import { useState } from "react";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { documentRef, useApi } from "./api";
import styles from "./dashboard.module.css";
import type { Candidate, Interview } from "./workspace";
import { useWorkspace } from "./workspace-context";

const sourceLabels = {
  resume: "Résumé",
  profile: "LinkedIn PDF",
  github: "GitHub",
};

function sourceStatus(source: NonNullable<Candidate["materials"]>[number]) {
  if (source.state === "ready") return source.error ? "Partial" : "Ready";
  if (source.state === "waiting") return "Waiting for API quota";
  if (source.state === "failed") return "Unavailable";
  return "Processing";
}

function Sharing({
  item,
  person,
  token,
}: {
  item: Interview;
  person?: Candidate;
  token: string;
}) {
  const api = useApi();
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const url = `${window.location.origin}/invite#${token}`;
  const text = `Register for the ${item.role} interview with Chakra (${item.duration} min): ${url}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Link copied.");
    } catch {
      setNotice("Select the link above to copy it.");
    }
  }
  async function send() {
    setSending(true);
    setNotice("");
    try {
      await api("send", {
        email: person ? undefined : email.trim(),
        token,
        requestId: crypto.randomUUID(),
      });
      setNotice("Invitation submitted for delivery.");
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="grid gap-3">
      <div className="flex gap-2 min-w-0">
        <Input
          className="min-w-0 rounded-xl h-10"
          readOnly
          value={url}
          aria-label="Interview link"
          onFocus={(e) => e.target.select()}
        />
        <Button variant="outline" className="rounded-xl h-10" onClick={copy}>
          {notice === "Link copied." ? <Check /> : <Copy />}Copy link
        </Button>
        <a
          className="inline-flex items-center justify-center rounded-xl size-10 border bg-card shrink-0 hover:bg-muted"
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          title="Share on WhatsApp"
        >
          <MessageCircle size={18} />
          <span className="sr-only">Share on WhatsApp</span>
        </a>
      </div>
      <form
        className="grid gap-2 sm:flex sm:items-center"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {person ? (
          <span className="flex-1 text-sm text-muted-foreground wrap-anywhere">
            {person.email}
          </span>
        ) : (
          <Input
            aria-label="Recipient email"
            type="email"
            value={email}
            required
            placeholder="Candidate email"
            className="min-w-0 h-11 rounded-xl"
            onChange={(e) => {
              setEmail(e.target.value);
              setNotice("");
            }}
          />
        )}
        <ShineButton type="submit" disabled={sending}>
          {sending ? <RefreshCw className="animate-spin" /> : <Send />}
          {sending ? "Sending…" : "Send invitation"}
        </ShineButton>
      </form>
      {notice && <output className="text-sm">{notice}</output>}
    </div>
  );
}

function SourceIssues({
  person,
  refresh,
}: {
  person: Candidate;
  refresh: () => Promise<void>;
}) {
  const [notice, setNotice] = useState("");
  const api = useApi();
  async function retry(kind: string, file?: File) {
    try {
      setNotice("Submitting…");
      await api(`candidates/${person.id}/retry`, {
        kind,
        replacement: file ? await documentRef(api, file) : undefined,
        authorized: !!file,
      });
      setNotice("");
      await refresh();
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  function uploadPdf(kind: "profile" | "resume", label: string) {
    return (
      <label className="text-sm font-medium underline cursor-pointer p-1 focus-within:outline">
        {label}
        <input
          type="file"
          className="sr-only"
          accept=".pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (
              f &&
              window.confirm(
                "Confirm that you have permission to process this PDF with OpenAI.",
              )
            )
              void retry(kind, f);
            e.target.value = "";
          }}
        />
      </label>
    );
  }
  const offerProfilePdf =
    person.linkedin && !person.materials?.some((s) => s.kind === "profile");
  return (
    <>
      {person.materials
        ?.filter((s) => s.state === "failed")
        .map((s) => (
          <div
            className="bg-muted/70 p-3 rounded-xl grid gap-2 text-sm"
            key={s.kind}
          >
            <strong>{sourceLabels[s.kind]}</strong>
            <p>{s.error}</p>
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" size="sm" onClick={() => retry(s.kind)}>
                <RefreshCw />
                Retry
              </Button>
              {(s.kind === "resume" || s.kind === "profile") &&
                uploadPdf(s.kind, "Replace PDF")}
            </div>
          </div>
        ))}
      {offerProfilePdf && uploadPdf("profile", "Add LinkedIn PDF")}
      {notice && <output>{notice}</output>}
    </>
  );
}

export function InvitePanel({
  id,
  refresh,
}: {
  id?: string;
  refresh: () => Promise<void>;
}) {
  const { interviews, candidates, show } = useWorkspace();
  const active = interviews.filter((i) => i.status === "Active");
  const [selected, setSelected] = useState(id);
  const item = selected ? active.find((i) => i.id === selected) : active[0];
  const people = candidates.filter((c) => c.interviewId === item?.id);
  const [filter, setFilter] = useState("");
  return (
    <DialogContent
      className={cn(styles.panel, "sm:max-w-xl max-h-[90dvh] overflow-y-auto")}
    >
      <DialogHeader>
        <DialogTitle>Invite candidates</DialogTitle>
        <DialogDescription>
          {item
            ? item.mode === "personalized"
              ? "Each candidate gets a private link after résumé processing."
              : "Share one link. Each candidate verifies their own email."
            : "Create an active interview before inviting candidates."}
        </DialogDescription>
      </DialogHeader>
      {!item ? (
        <ShineButton onClick={() => show({ type: "form" })}>
          <Plus />
          Create interview
        </ShineButton>
      ) : (
        <>
          {!id && (
            <NativeSelect
              className="w-full"
              value={item.id}
              onChange={(e) => {
                setSelected(e.target.value);
                setFilter("");
              }}
              aria-label="Select interview"
            >
              {active.map((i) => (
                <NativeSelectOption key={i.id} value={i.id}>
                  {i.role}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          <div className="rounded-2xl p-4 bg-gradient-to-r from-accent via-muted to-accent/40 flex items-center gap-3">
            <span className="rounded-full bg-card p-3 text-primary">
              {item.mode === "general" ? <Link2 /> : <Mail />}
            </span>
            <div className="min-w-0">
              <h3 className="font-semibold wrap-anywhere">{item.role}</h3>
              <p className="text-sm text-muted-foreground">
                {item.duration} min ·{" "}
                {item.mode === "personalized" ? "Personalized" : "General"}
              </p>
            </div>
          </div>
          {item.token && (
            <Sharing key={item.token} item={item} token={item.token} />
          )}
          {item.mode === "personalized" && (
            <>
              <div className="flex gap-2 items-center justify-between flex-wrap">
                <strong>
                  {people.filter((p) => p.token).length} of {people.length}{" "}
                  ready
                </strong>
                <ShineButton
                  onClick={() => show({ type: "form", item, adding: true })}
                >
                  <Plus />
                  Add candidates
                </ShineButton>
              </div>
              {people.length > 4 && (
                <Input
                  aria-label="Find a candidate"
                  placeholder="Search name or email"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              )}
              {people
                .filter((p) =>
                  `${p.name} ${p.email}`
                    .toLowerCase()
                    .includes(filter.toLowerCase()),
                )
                .map((person) => (
                  <div
                    key={person.id}
                    className="border-t pt-4 grid gap-3 min-w-0"
                  >
                    <div className="flex gap-2 items-center justify-between">
                      <strong className="wrap-anywhere">{person.name}</strong>
                      <span className="text-primary text-sm font-medium">
                        {person.status}
                      </span>
                    </div>
                    {!person.token && (
                      <p className="text-sm text-muted-foreground break-all">
                        {person.email}
                      </p>
                    )}
                    {person.materials?.length ? (
                      <div className="flex gap-2 flex-wrap">
                        {person.materials.map((material) => (
                          <span
                            key={material.kind}
                            className="rounded-full bg-muted px-2.5 py-1 text-xs"
                          >
                            {sourceLabels[material.kind]} ·{" "}
                            {sourceStatus(material)}
                          </span>
                        ))}
                        {person.linkedin && (
                          <span className="rounded-full bg-muted px-2.5 py-1 text-xs">
                            LinkedIn URL · Reference only
                          </span>
                        )}
                        {person.materials.map(
                          (s) =>
                            s.state === "ready" &&
                            s.error && (
                              <p
                                key={s.kind}
                                className="w-full text-xs text-muted-foreground"
                              >
                                {s.error}
                              </p>
                            ),
                        )}
                      </div>
                    ) : null}
                    <SourceIssues person={person} refresh={refresh} />
                    {person.token && (
                      <Sharing
                        item={item}
                        person={person}
                        token={person.token}
                      />
                    )}
                  </div>
                ))}
            </>
          )}
        </>
      )}
    </DialogContent>
  );
}
