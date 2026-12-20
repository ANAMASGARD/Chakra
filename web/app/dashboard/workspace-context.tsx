"use client";

import { createContext, useContext } from "react";
import type { InterviewAction } from "./interviews";
import type { Candidate, Interview, Pipeline, Workspace } from "./workspace";

export type Panel =
  | { type: "form"; item?: Interview; adding?: boolean }
  | { type: "share"; id: string }
  | { type: "candidate"; person: Candidate }
  | { type: "search" | "activity" | "add" | "pipeline" };

export const WorkspaceContext = createContext<
  | (Workspace & {
      roles: Map<string, Interview>;
      pipeline: Pipeline;
      show: (panel: Panel) => void;
      openCandidate: (person: Candidate) => void;
      manage: (action: InterviewAction, item: Interview) => void;
      dark: boolean;
      setDark: (dark: boolean) => void;
    })
  | null
>(null);

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("Recruiter pages require the dashboard layout");
  return value;
}
