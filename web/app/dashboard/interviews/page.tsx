"use client";

import { InterviewList } from "../interviews";
import { PageHeading } from "../page-heading";
import { useWorkspace } from "../workspace-context";

export default function Interviews() {
  const { interviews, candidates, manage } = useWorkspace();
  return (
    <>
      <PageHeading
        title="Interviews"
        description="Manage your first-round voice interviews."
      />
      <InterviewList
        key={interviews.length}
        interviews={interviews}
        candidates={candidates}
        manage={manage}
      />
    </>
  );
}
