import { useState } from "react";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import styles from "./dashboard.module.css";
import { type Candidate, type Interview, sources } from "./workspace";

export type NewCandidate = Pick<Candidate, "name" | "interviewId" | "source">;

export function CandidateForm({
  interviews,
  defaultRole,
  onCreate,
  onAdd,
}: {
  interviews: Interview[];
  defaultRole?: string;
  onCreate: () => void;
  onAdd: (input: NewCandidate) => void;
}) {
  const [error, setError] = useState(false);
  return (
    <DialogContent
      className={cn(styles.panel, "max-h-[90dvh] overflow-y-auto sm:max-w-md")}
    >
      <DialogHeader>
        <DialogTitle>Add candidate</DialogTitle>
        <DialogDescription>
          {interviews.length
            ? "Add a candidate to the sample pipeline. No invitation will be sent."
            : "Create an active interview before adding a candidate."}
        </DialogDescription>
      </DialogHeader>
      {interviews.length ? (
        <form
          className="grid gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const name = String(data.get("name")).trim();
            if (!name) {
              setError(true);
              e.currentTarget.querySelector("input")?.focus();
              return;
            }
            onAdd({
              name,
              interviewId: String(data.get("interviewId")),
              source: data.get("source") as Candidate["source"],
            });
          }}
        >
          <FieldGroup>
            <Field data-invalid={error}>
              <FieldLabel htmlFor="candidate-name">Full name</FieldLabel>
              <Input
                required
                id="candidate-name"
                name="name"
                maxLength={80}
                aria-invalid={error}
                onChange={() => setError(false)}
              />
              {error && <FieldError>Enter a candidate name.</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="candidate-interview">Interview</FieldLabel>
              <NativeSelect
                className="w-full"
                id="candidate-interview"
                name="interviewId"
                defaultValue={defaultRole}
                required
              >
                {interviews.map((i) => (
                  <NativeSelectOption key={i.id} value={i.id}>
                    {i.role}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="candidate-source">Source</FieldLabel>
              <NativeSelect
                className="w-full"
                id="candidate-source"
                name="source"
              >
                {sources.map((source) => (
                  <NativeSelectOption key={source}>{source}</NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" type="button" />}>
              Cancel
            </DialogClose>
            <ShineButton type="submit">Add candidate</ShineButton>
          </DialogFooter>
        </form>
      ) : (
        <ShineButton onClick={onCreate}>Create interview</ShineButton>
      )}
    </DialogContent>
  );
}
