"use client";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { CandidateCard } from "../candidates";
import styles from "../candidates/candidates.module.css";
import { PageHeading } from "../page-heading";
import { useWorkspace } from "../workspace-context";

export default function Reviews() {
  const { candidates, roles, openCandidate } = useWorkspace();
  const pending = candidates.filter((c) => c.status === "Review needed");
  return (
    <>
      <PageHeading
        title="Reviews"
        description="Review the interview excerpts behind each rubric score."
        action={null}
      />
      {pending.length ? (
        <div className={styles.grid}>
          {pending.map((person) => (
            <CandidateCard
              key={person.id}
              person={person}
              role={roles.get(person.interviewId)?.role}
              onOpen={() => openCandidate(person)}
            />
          ))}
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>All caught up</EmptyTitle>
            <EmptyDescription>
              You’ve reviewed every completed interview.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
}
