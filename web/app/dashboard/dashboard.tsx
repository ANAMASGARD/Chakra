"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { CandidateForm, type NewCandidate } from "./candidate-form";
import { CandidateDetails } from "./candidates";
import styles from "./dashboard.module.css";
import { InterviewForm } from "./interview-form";
import type { InterviewAction } from "./interviews";
import { RecruiterSidebar, SearchDialog } from "./navigation";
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

  function save(input: InterviewInput) {
    const item = panel?.type === "form" ? panel.item : undefined;
    const next = {
      ...input,
      pinned: item?.pinned ?? false,
      id: item?.id ?? crypto.randomUUID(),
    };
    setInterviews((list) => [next, ...list.filter((i) => i.id !== next.id)]);
    let result = item ? "updated" : "created";
    if (next.status === "Draft") result = "draft saved";
    else if (item?.status === "Draft") result = "activated";
    notify(`${next.role} ${result}`);
    setPanel(null);
    if (!item && panel?.type === "form") router.push("/dashboard/interviews");
  }

  function manage(action: InterviewAction, item: Interview) {
    if (action === "edit") return edit(item);
    if (action === "candidates")
      return router.push(
        `/dashboard/candidates?role=${encodeURIComponent(item.id)}`,
      );
    if (action === "duplicate") {
      save({
        ...item,
        role: `${item.role.slice(0, 73)} (copy)`,
        status: "Draft",
      });
      return;
    }
    if (action === "toggle" && item.status === "Draft") return edit(item);
    const next = { ...item };
    let update: string;
    if (action === "pin") {
      next.pinned = !item.pinned;
      update = next.pinned ? "pinned" : "unpinned";
    } else if (action === "toggle") {
      next.status = item.status === "Active" ? "Paused" : "Active";
      update = next.status === "Active" ? "resumed" : "paused";
    } else {
      next.status = item.status === "Archived" ? "Draft" : "Archived";
      next.pinned = false;
      update = next.status === "Draft" ? "restored as a draft" : "archived";
    }
    setInterviews((list) => list.map((i) => (i.id === next.id ? next : i)));
    notify(`${item.role} ${update}`);
  }

  function addCandidate(input: NewCandidate) {
    const person: Candidate = {
      ...input,
      id: crypto.randomUUID(),
      invitedAt: initial.today,
      status: "Invited",
    };
    setCandidates((list) => [person, ...list]);
    notify(
      `${person.name} added to ${roles.get(person.interviewId)?.role}`,
      "invited",
    );
    setPanel(null);
    router.push("/dashboard/candidates");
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
      <RecruiterSidebar openSearch={() => setPanel({ type: "search" })} />
      <SidebarInset className="min-w-0">
        <div className={styles.workspace}>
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
            {children}
          </WorkspaceContext>
          <footer className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline">Sample data</Badge> Changes reset on
            reload.
          </footer>
        </div>
      </SidebarInset>
      <Dialog
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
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
        {panel?.type === "add" && (
          <CandidateForm
            interviews={interviews.filter((i) => i.status === "Active")}
            onAdd={addCandidate}
            defaultRole={searchParams.get("role") ?? undefined}
            onCreate={() => setPanel({ type: "form" })}
          />
        )}
        {panel?.type === "form" && (
          <InterviewForm interview={panel.item} onSave={save} />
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
    </SidebarProvider>
  );
}
