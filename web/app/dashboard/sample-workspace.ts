import {
  type Activity,
  type Candidate,
  type Interview,
  offsetDay,
  sources,
  type Workspace,
} from "./workspace";

const interviews: Interview[] = [
  {
    id: "frontend",
    role: "Frontend Engineer",
    duration: 30,
    rubric: "React fundamentals\nAccessibility\nPerformance debugging",
    status: "Active",
    pinned: true,
  },
  {
    id: "design",
    role: "Product Designer",
    duration: 20,
    rubric: "User research\nDesign decisions\nPrototyping",
    status: "Active",
    pinned: true,
  },
  {
    id: "backend",
    role: "Backend Engineer",
    duration: 45,
    rubric: "API design\nDatabase performance\nReliability",
    status: "Active",
    pinned: true,
  },
  {
    id: "data",
    role: "Data Analyst",
    duration: 30,
    rubric: "SQL\nData quality\nCommunicating insights",
    status: "Paused",
    pinned: false,
  },
  {
    id: "mobile",
    role: "Mobile Engineer",
    duration: 30,
    rubric: "Mobile architecture\nOffline support\nTesting",
    status: "Active",
    pinned: false,
  },
  {
    id: "platform",
    role: "Platform Engineer",
    duration: 45,
    rubric: "Infrastructure\nObservability\nIncident response",
    status: "Draft",
    pinned: false,
  },
];

const sampleNames = [
  "Nina Patel",
  "Nikhil Bose",
  "Leah Chen",
  "Diya Kapoor",
  "Aarav Jain",
  "Liam Park",
  "Isha Sen",
  "Noah Wilson",
  "Priya Nair",
  "Sana Joshi",
  "Vijay Krishnan",
  "Alex Morgan",
  "Reva Das",
  "Sara Ahmed",
  "Rishi Menon",
  "James Wong",
  "Aisha Malik",
  "Eva Jones",
  "Kavya Singh",
  "Tara Roy",
  "Neha Rao",
  "Kiran Sethi",
  "Zara Ali",
  "Sameer Khan",
  "Anil Varma",
  "Dev Arora",
  "Noor Mehta",
  "Ishaan Shah",
  "Sofia Chen",
  "Jai Nair",
  "Riya Rao",
  "Ira Bose",
  "Krish Patel",
  "Esha Jain",
  "Arya Kapur",
  "Meera Roy",
  "Sam Lee",
  "Rhea Sen",
  "Ali Patel",
  "Jaya Das",
  "Mira Kapoor",
  "Mina Shah",
  "Nisha Verma",
  "Aditya Sinha",
];

const activity: Activity[] = [
  {
    text: "Ananya Rao completed the Frontend Engineer interview",
    time: "12 min ago",
    type: "completed",
  },
  {
    text: "You invited 3 candidates to Product Designer",
    time: "25 min ago",
    type: "invited",
  },
  {
    text: "Kabir Shah completed the Backend Engineer interview",
    time: "38 min ago",
    type: "completed",
  },
  {
    text: "You reviewed Nina Patel’s interview",
    time: "55 min ago",
    type: "review",
  },
];

// Fictional excerpts for the UI. A missing report never generates a score.
const reports = [
  {
    name: "Ananya Rao",
    role: "frontend",
    avatar: 16,
    skill: "Performance debugging",
    score: 94,
    time: "04:12",
    insight:
      "Isolated a costly re-render with the React profiler and verified the fix.",
    quote:
      "I used the React profiler to find which rows were rendering on every keystroke. After we moved the input state, only the edited row rendered.",
  },
  {
    name: "Kabir Shah",
    role: "backend",
    avatar: 59,
    skill: "Reliability",
    score: 92,
    time: "08:47",
    insight:
      "Explained how an idempotency key prevents duplicate orders on retries.",
    quote:
      "We stored an idempotency key with each order. If the client retried after a timeout, we returned the original order instead of creating a second one.",
  },
  {
    name: "Maya Thomas",
    role: "design",
    avatar: 5,
    skill: "User research",
    score: 90,
    time: "05:21",
    insight:
      "Used a second usability test to check whether the new layout worked.",
    quote:
      "Three of the five participants missed the save button. I moved it next to the field and ran the same task with five new participants.",
  },
  {
    name: "Arjun Mehta",
    role: "mobile",
    avatar: 60,
    skill: "Offline support",
    score: 88,
    time: "07:35",
    insight:
      "Described a local queue that keeps offline edits safe during a disconnect.",
    quote:
      "I kept edits in a local queue and showed a pending state until the server acknowledged each change.",
  },
  {
    name: "Nina Patel",
    role: "frontend",
    avatar: 32,
    skill: "Accessibility",
    score: 91,
    time: "11:39",
    insight:
      "Caught a keyboard focus issue and tested the fix with a screen reader.",
    quote:
      "I could tab out of the dialog into the nav, so we contained the focus and checked the order again with VoiceOver.",
  },
  {
    name: "Nikhil Bose",
    role: "data",
    avatar: 8,
    skill: "Data quality",
    score: 86,
    time: "09:30",
    insight: "Traced a jump in revenue to duplicate rows in a customer join.",
    quote:
      "I counted distinct order IDs before and after each join. The customer table had two records for each changed address.",
  },
];

const roles = ["frontend", "backend", "design", "mobile"];

// Daily counts are expanded into individual records so all charts, filters
// and review actions share the same source of truth.
function dates(today: string, counts: number[]) {
  return counts.flatMap((count, i) =>
    Array<string>(count).fill(offsetDay(today, -i)),
  );
}

export function sampleWorkspace(today: string): Workspace {
  const invited = dates(today, [6, 8, 5, 7, 4, 6, 3, 1, 1, 2, 1, 1, 2, 1]);
  const completed = dates(today, [4, 6, 3, 4, 2, 3, 2, 1, 1, 2, 0, 1, 1, 0]);
  const names = [...reports.slice(0, 4).map((r) => r.name), ...sampleNames];
  const candidates = names.map((name, i): Candidate => {
    const report = reports[i];
    const remaining = i - completed.length;
    const slot = remaining - 5;
    const interviewId = report?.role ?? roles[i % roles.length];
    const interview = interviews.find((item) => item.id === interviewId);
    const status =
      i < 4
        ? "Review needed"
        : i < 14
          ? "Advanced"
          : remaining < 0
            ? "Reviewed"
            : slot < 0
              ? "In progress"
              : "Invited";
    return {
      id: `example-${i}`,
      name,
      interviewId,
      status,
      source: sources[i % sources.length],
      invitedAt: invited[(i + names.length - completed.length) % names.length],
      scheduledAt:
        slot < 0
          ? undefined
          : offsetDay(today, slot < 4 ? 1 : slot - 2) +
            "T" +
            ["09:00", "10:30", "13:15", "16:00"][slot % 4],
      completedAt: completed[i],
      minutes: completed[i]
        ? (interview?.duration ?? 30) - ((i * 3) % 9)
        : undefined,
      avatar: report ? `/dashboard/${report.avatar}.jpg` : undefined,
      evaluation: report,
    };
  });
  return { today, interviews, candidates, activity };
}
