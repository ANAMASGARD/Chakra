export type InterviewStatus = "Draft" | "Active" | "Paused" | "Archived";

export type Interview = {
  id: string;
  role: string;
  context?: string;
  mode?: "general" | "personalized";
  template?: string;
  revision?: number;
  token?: string;
  duration: number;
  rubric: string;
  status: InterviewStatus;
  pinned: boolean;
};

export type InterviewInput = Pick<
  Interview,
  "role" | "context" | "mode" | "template" | "duration" | "rubric" | "status"
>;

export type Evaluation = {
  skill: string;
  score: number;
  insight: string;
  quote: string;
  time: string;
};

export const sources = ["LinkedIn", "Referral", "Careers", "Indeed"] as const;
export type Candidate = {
  id: string;
  name: string;
  avatar?: string;
  email?: string;
  github?: string;
  linkedin?: string;
  token?: string;
  materials?: {
    kind: "resume" | "github" | "profile";
    state: string;
    error?: string;
  }[];
  interviewId: string;
  source: (typeof sources)[number];
  status:
    | "Ready"
    | "Processing"
    | "Needs attention"
    | "Registered"
    | "Expired"
    | "Invited"
    | "In progress"
    | "Review needed"
    | "Reviewed"
    | "Advanced"
    | "Rejected"
    | "Incomplete";
  invitedAt: string;
  scheduledAt?: string;
  completedAt?: string;
  minutes?: number;
  evaluation?: { score: number; insight: string };
  attemptId?: string;
  reportState?: string;
  waiveCamera?: boolean;
  waiveFullscreen?: boolean;
};

export type Activity = {
  text: string;
  time: string;
  type: "completed" | "interview" | "review" | "invited";
};

export type Workspace = {
  today: string;
  interviews: Interview[];
  candidates: Candidate[];
  activity: Activity[];
};

// Calendar days in the workspace time zone. Keep date-only values out of the
// browser's local time zone so the server and client render the same day.
export function offsetDay(day: string, offset: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function formatDay(
  day: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
) {
  return new Date(day).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
}

export function percent(count: number, total: number) {
  return total ? (count / total) * 100 : 0;
}

export function getPipeline(candidates: Candidate[]) {
  const advanced = candidates.filter((c) => c.status === "Advanced").length;
  const reviewed =
    candidates.filter((c) => c.status === "Reviewed" || c.status === "Rejected")
      .length + advanced;
  const pending = candidates.filter((c) => c.status === "Review needed").length;
  const completed = reviewed + pending;
  const started =
    completed + candidates.filter((c) => c.status === "In progress").length;
  const invited = candidates.length;
  const stages = [
    { name: "Candidates", value: invited },
    { name: "Started", value: started },
    { name: "Completed", value: completed },
    { name: "Reviewed", value: reviewed },
    { name: "Advanced", value: advanced },
  ];
  const segments = [
    { name: "Reviewed", value: reviewed, color: "var(--chart-1)" },
    { name: "Candidates", value: invited - started, color: "var(--chart-2)" },
    {
      name: "In progress",
      value: started - completed,
      color: "var(--chart-3)",
    },
    { name: "To review", value: pending, color: "var(--chart-4)" },
  ];
  return {
    invited,
    started,
    completed,
    reviewed,
    pending,
    advanced,
    stages,
    segments,
  };
}

export type Pipeline = ReturnType<typeof getPipeline>;

export function dailyActivity(
  candidates: Candidate[],
  today: string,
  days: number,
) {
  const rows = Array.from({ length: days }, (_, i) => ({
    date: offsetDay(today, i - days + 1),
    invited: 0,
    completed: 0,
    minutes: 0,
    timed: 0,
  }));
  const byDate = new Map(rows.map((row) => [row.date, row]));
  for (const candidate of candidates) {
    const invited = byDate.get(candidate.invitedAt.slice(0, 10));
    if (invited) invited.invited++;
    const day =
      candidate.completedAt && byDate.get(candidate.completedAt.slice(0, 10));
    if (!day) continue;
    day.completed++;
    if (candidate.minutes != null) {
      day.minutes += candidate.minutes;
      day.timed++;
    }
  }
  return rows.map((row) => ({
    ...row,
    label: formatDay(row.date),
    average: row.timed ? Math.round(row.minutes / row.timed) : null,
  }));
}
