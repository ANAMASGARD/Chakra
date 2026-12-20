"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { ActivityList, PipelineDetails } from "./activity";
import { prepare, useApi } from "./api";
import { CandidateDetails } from "./candidates";
import styles from "./dashboard.module.css";
import type { Person } from "./imports";
import { InterviewForm } from "./interview-form";
import type { InterviewAction } from "./interviews";
import { RecruiterSidebar, SearchDialog } from "./navigation";
import { InvitePanel } from "./share";
import {
  type Activity,
  type Candidate,
  getPipeline,
  type Interview,
  type InterviewInput,
  type Workspace,
} from "./workspace";
import { type Panel, WorkspaceContext } from "./workspace-context";

function useAppearance() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const systemDark = window.matchMedia(
      "(prefers-color-scheme: dark)",
    ).matches;
    try {
      const saved = localStorage.getItem("chakra-theme");
      setDark(saved ? saved === "dark" : systemDark);
    } catch {
      setDark(systemDark);
    }
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);
  function change(next: boolean) {
    setDark(next);
    try {
      localStorage.setItem("chakra-theme", next ? "dark" : "light");
    } catch {
      // The theme still works for this visit if browser storage is disabled.
    }
  }
  return { dark, change };
}

export function Dashboard({
  initial,
  children,
}: {
  initial: Workspace;
  children: ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [interviews, setInterviews] = useState(initial.interviews);
  const [candidates, setCandidates] = useState(initial.candidates);
  const [activity, setActivity] = useState(initial.activity);
  const api = useApi();
  const [busy, setBusy] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++latest.current;
    try {
      const data =
        await api<Pick<Workspace, "interviews" | "candidates">>("workspace");
      if (n !== latest.current) return;
      setInterviews(data.interviews);
      setCandidates(data.candidates);
      setLoaded(true);
      setError("");
    } catch (e) {
      if (n === latest.current) setError((e as Error).message);
    }
  }, [api]);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  const pending = candidates.some(
    (c) =>
      c.materials?.some(
        (m) => m.state === "pending" || m.state === "running",
      ) &&
      interviews.some((i) => i.id === c.interviewId && i.status === "Active"),
  );
  useEffect(() => {
    const interval = window.setInterval(
      () => {
        if (!document.hidden) void refresh();
      },
      pending ? 3000 : 30000,
    );
    return () => window.clearInterval(interval);
  }, [pending, refresh]);
  const { dark, change } = useAppearance();
  const roles = new Map(interviews.map((i) => [i.id, i]));
  const pipeline = getPipeline(candidates);
  const showCandidate = (person: Candidate) =>
    setPanel({ type: "candidate", person });
  const edit = (item: Interview) => setPanel({ type: "form", item });

  useEffect(() => {
    function search(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const shortcut =
        e.key === "/" &&
        !(
          e.target instanceof HTMLElement &&
          e.target.closest('input, textarea, select, [contenteditable="true"]')
        );
      if (
        shortcut ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")
      ) {
        e.preventDefault();
        setPanel((current) => current ?? { type: "search" });
      }
    }
    window.addEventListener("keydown", search);
    return () => window.removeEventListener("keydown", search);
  }, []);

  function notify(text: string, type: Activity["type"] = "interview") {
    setActivity((entries) => [{ text, type, time: "Just now" }, ...entries]);
    toast.add({ title: text, type: "success" });
  }

  async function persist(item: Interview, people: Person[] = []) {
    const { token: _, ...fields } = item;
    setBusy("Saving…");
    try {
      const rows = await prepare(api, people, setBusy);
      setBusy("Saving…");
      await api("interviews", {
        requestId: crypto.randomUUID(),
        interview: { ...fields, people: rows },
      });
      await refresh();
    } finally {
      setBusy("");
    }
  }
  async function save(input: InterviewInput, people: Person[], id: string) {
    const item = panel?.type === "form" ? panel.item : undefined;
    const next: Interview = {
      ...item,
      ...input,
      pinned: item?.pinned ?? false,
      id,
    };
    await persist(next, people);
    notify(
      next.role +
        (next.status === "Draft"
          ? " draft saved"
          : item
            ? " updated"
            : " created"),
    );
    const invite =
      next.status === "Active" &&
      (!item || item.status === "Draft" || people.length > 0);
    setPanel(invite ? { type: "share", id: next.id } : null);
    if (!item) router.push("/dashboard/interviews");
  }

  function manage(action: InterviewAction, item: Interview) {
    if (action === "share") return setPanel({ type: "share", id: item.id });
    if (action === "candidates")
      return router.push(
        `/dashboard/candidates?role=${encodeURIComponent(item.id)}`,
      );
    if (action === "edit" || (action === "toggle" && item.status === "Draft"))
      return edit(item);
    const next = { ...item };
    if (action === "duplicate") {
      next.id = crypto.randomUUID();
      next.revision = 0;
      next.role = `${item.role.slice(0, 73)} (copy)`;
      next.status = "Draft";
      next.pinned = false;
    } else if (action === "pin") next.pinned = !item.pinned;
    else if (action === "toggle")
      next.status = item.status === "Active" ? "Paused" : "Active";
    else {
      if (
        item.status !== "Archived" &&
        !window.confirm(
          "Archive this interview? Links will stop working. Personalization data will be deleted after 30 days.",
        )
      )
        return;
      next.status = item.status === "Archived" ? "Draft" : "Archived";
      next.pinned = false;
    }
    void persist(next)
      .then(() => notify(`${next.role} updated`))
      .catch((e) => toast.add({ type: "error", title: e.message }));
  }

  function markReviewed(person: Candidate) {
    setCandidates((list) =>
      list.map((c) => (c.id === person.id ? { ...c, status: "Reviewed" } : c)),
    );
    notify(`You reviewed ${person.name}’s interview`, "review");
    setPanel(null);
  }

  return (
    <SidebarProvider
      style={
        { "--sidebar-width": "clamp(13.5rem,18.1vw,17rem)" } as CSSProperties
      }
    >
      <WorkspaceContext
        value={{
          today: initial.today,
          interviews,
          candidates,
          activity,
          roles,
          pipeline,
          show: setPanel,
          openCandidate: showCandidate,
          manage,
          dark,
          setDark: change,
        }}
      >
        <RecruiterSidebar openSearch={() => setPanel({ type: "search" })} />
        <SidebarInset className="min-w-0">
          <div className={styles.workspace}>
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}{" "}
                <Button variant="link" onClick={() => void refresh()}>
                  Retry
                </Button>
              </p>
            )}
            {!loaded && !error && <output>Loading interviews…</output>}
            <div className={loaded ? "contents" : "hidden"}>{children}</div>
          </div>
        </SidebarInset>
        <Dialog
          open={panel !== null}
          onOpenChange={(open) => {
            if (!open && !busy) setPanel(null);
          }}
        >
          {panel?.type === "pipeline" && (
            <PipelineDetails
              pipeline={pipeline}
              onOpen={() => {
                setPanel(null);
                router.push("/dashboard/candidates");
              }}
            />
          )}
          {(panel?.type === "share" || panel?.type === "add") && (
            <InvitePanel
              id={
                panel.type === "share"
                  ? panel.id
                  : (searchParams.get("role") ?? undefined)
              }
              refresh={refresh}
            />
          )}
          {panel?.type === "form" && (
            <InterviewForm
              interview={panel.item}
              hasPeople={candidates.some(
                (c) =>
                  c.interviewId === panel.item?.id && c.status !== "Expired",
              )}
              adding={panel.adding}
              busy={busy}
              onSave={save}
            />
          )}
          {panel?.type === "candidate" && (
            <CandidateDetails
              person={panel.person}
              role={roles.get(panel.person.interviewId)}
              onReview={() => markReviewed(panel.person)}
            />
          )}

          {panel?.type === "search" && (
            <SearchDialog
              interviews={interviews.filter((i) => i.status !== "Archived")}
              candidates={candidates}
              onInterview={edit}
              onCandidate={showCandidate}
            />
          )}
          {panel?.type === "activity" && (
            <DialogContent
              className={cn(
                styles.panel,
                "max-h-[85dvh] overflow-y-auto sm:max-w-md",
              )}
            >
              <DialogHeader>
                <DialogTitle>Recent activity</DialogTitle>
              </DialogHeader>
              <ActivityList entries={activity} />
            </DialogContent>
          )}
        </Dialog>
      </WorkspaceContext>
    </SidebarProvider>
  );
}
