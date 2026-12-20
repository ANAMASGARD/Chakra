import {
  Building2,
  Check,
  Clock3,
  UserRoundPlus,
  WandSparkles,
} from "lucide-react";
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
    return "Email verified. Registration is complete.";
  if (person.status === "Ready")
    return "Ready to share a private interview link.";
  if (person.status === "Processing")
    return "Preparing the interview from candidate materials.";
  if (person.status === "Needs attention")
    return "Open Invite candidates to retry or replace the résumé.";
  if (person.status === "Expired") return "The retention period has ended.";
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
            <dd>{evaluation ? `${evaluation.score}%` : "—"}</dd>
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
  onReview,
}: {
  person: Candidate;
  role?: Interview;
  onReview: () => void;
}) {
  const evidence = person.evaluation;
  return (
    <DialogContent
      className={cn(styles.panel, "max-h-[90dvh] overflow-y-auto sm:max-w-md")}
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
      {evidence ? (
        <figure className="grid gap-3">
          <figcaption className="flex items-center justify-between gap-2 font-semibold">
            {evidence.skill} <span>{evidence.score}%</span>
          </figcaption>
          <p>{evidence.insight}</p>
          <blockquote className="grid gap-2 rounded-xl bg-muted p-4 leading-relaxed">
            <span className="flex items-center gap-1.5 text-xs font-medium text-primary">
              <Clock3 size={14} />
              Candidate at {evidence.time}
            </span>
            “{evidence.quote}”
          </blockquote>
        </figure>
      ) : (
        <p>{note(person)}</p>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
        {person.status === "Review needed" && (
          <Button onClick={onReview}>
            <Check data-icon="inline-start" />
            Mark reviewed
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}
