import { Building2, UserRoundPlus, WandSparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { CandidateAvatar } from "./candidate-avatar";
import s from "./candidates/candidates.module.css";
import styles from "./dashboard.module.css";
import { Access, Report } from "./report";
import { type Candidate, formatDay, type Interview } from "./workspace";

function Source({ source }: { source: Candidate["source"] }) {
  if (source === "LinkedIn")
    return (
      <>
        <span className={s.sourceIcon} aria-hidden>
          in
        </span>
        LinkedIn
      </>
    );
  if (source === "Indeed")
    return (
      <>
        <span className={s.sourceIcon} aria-hidden>
          i
        </span>
        Indeed
      </>
    );
  const Icon = source === "Referral" ? UserRoundPlus : Building2;
  return (
    <>
      <Icon size={15} className="text-primary" aria-hidden />
      {source}
    </>
  );
}

function note(person: Candidate) {
  if (person.status === "Registered")
    return "Email verified. Ready for consent and device checks.";
  if (person.status === "Ready")
    return "Ready to share a private interview link.";
  if (person.status === "Processing")
    return "Preparing the interview from candidate materials.";
  if (person.status === "Needs attention")
    return "Open Invite candidates to retry or replace the résumé.";
  if (person.status === "Expired") return "The retention period has ended.";
  if (person.reportState === "failed") return "Evaluation needs a retry.";
  if (person.reportState === "ready" && !person.evaluation)
    return "Open the report for per-skill evidence.";
  if (person.reportState && person.reportState !== "ready")
    return "Preparing the interview report…";
  if (person.evaluation) return person.evaluation.insight;
  if (person.status === "Invited")
    return person.scheduledAt
      ? "Scheduled for " +
          formatDay(person.scheduledAt.slice(0, 10)) +
          " at " +
          person.scheduledAt.slice(11, 16) +
          "."
      : "Waiting for the candidate to start the interview.";
  if (person.status === "In progress")
    return "Interview in progress. The transcript will be available after the call.";
  return "Insufficient evidence. No transcript excerpt is available for this interview.";
}

export function CandidateCard({
  person,
  role,
  onOpen,
}: {
  person: Candidate;
  role?: string;
  onOpen: () => void;
}) {
  const { evaluation } = person;
  const date = person.completedAt ?? person.invitedAt;
  return (
    <Card className={s.candidate}>
      <CardHeader>
        <CandidateAvatar person={person} />
        <CardTitle>
          <button type="button" onClick={onOpen} className={s.open}>
            {person.name}
          </button>
        </CardTitle>
        <div className="flex items-center justify-between gap-1.5">
          <CardDescription className="truncate">{role}</CardDescription>
          <Badge variant="secondary">
            {person.completedAt ? "Completed" : "Added"}{" "}
            {formatDay(date.slice(0, 10))}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <dl className={s.metadata}>
          <div>
            <dt>Rubric score</dt>
            <dd>{evaluation ? `${evaluation.score}/5` : "—"}</dd>
          </div>
          <div>
            <dt>Stage</dt>
            <dd>
              {person.status === "Review needed" ? "To review" : person.status}
            </dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>
              <Source source={person.source} />
            </dd>
          </div>
        </dl>
        <div className={s.insight}>
          <div>
            <WandSparkles size={16} aria-hidden />{" "}
            {evaluation ? "Reviews" : "Interview status"}
          </div>
          <p>{note(person)}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function CandidateDetails({
  person,
  role,
  refresh,
}: {
  person: Candidate;
  role?: Interview;
  refresh: () => Promise<void>;
}) {
  return (
    <DialogContent
      className={cn(
        styles.panel,
        "max-h-[90dvh] overflow-y-auto",
        person.completedAt ? "sm:max-w-3xl" : "sm:max-w-md",
      )}
    >
      <DialogHeader>
        <CandidateAvatar person={person} />
        <DialogTitle className="wrap-anywhere">{person.name}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {person.email} {role && `${role.role} · ${role.duration} min`}
        </DialogDescription>
      </DialogHeader>
      <Badge variant="secondary" data-status={person.status}>
        {person.status}
      </Badge>
      {(person.linkedin || person.github) && (
        <div className="flex gap-4 text-primary text-sm font-medium">
          {person.linkedin && (
            <a href={person.linkedin} target="_blank" rel="noreferrer">
              LinkedIn profile ↗
            </a>
          )}
          {person.github && (
            <a href={person.github} target="_blank" rel="noreferrer">
              GitHub profile ↗
            </a>
          )}
        </div>
      )}
      {person.attemptId && person.completedAt ? (
        <Report
          key={person.attemptId}
          id={person.attemptId}
          refresh={refresh}
        />
      ) : (
        <>
          <p>{note(person)}</p>
          <Access person={person} refresh={refresh} />
        </>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
      </DialogFooter>
    </DialogContent>
  );
}
