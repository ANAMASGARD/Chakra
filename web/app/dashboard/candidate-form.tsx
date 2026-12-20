import {
  Check,
  FileText,
  Plus,
  Sheet,
  Trash2,
  Upload,
  UserRound,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  blankPerson,
  columns,
  headers,
  type Sheet as ImportSheet,
  matchFiles,
  type Person,
  parseSheet,
  peopleFrom,
  problem,
} from "./imports";
import styles from "./interview-form.module.css";

function FileField({
  label,
  value,
  onChange,
  optional,
}: {
  label: string;
  value: File | string;
  onChange: (v: File | string) => void;
  optional?: boolean;
}) {
  return (
    <div className="grid min-w-0 content-start gap-2">
      <span className="text-sm font-medium">
        {label}{" "}
        {optional && (
          <span className="text-muted-foreground font-normal">(optional)</span>
        )}
      </span>
      <label className={styles.upload}>
        <input
          aria-label={label}
          type="file"
          accept=".pdf,application/pdf"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onChange(file);
            e.target.value = "";
          }}
        />
        {value ? <FileText size={18} /> : <Upload size={17} />}
        <span className="min-w-0 truncate">
          {value
            ? typeof value === "string"
              ? "Replace linked PDF"
              : value.name
            : "Choose PDF · Up to 4 MB"}
        </span>
      </label>
      {typeof value === "string" && value && (
        <Input
          aria-label={`${label} link`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {value && (
        <button
          type="button"
          className="text-xs cursor-pointer text-muted-foreground underline justify-self-start"
          onClick={() => onChange("")}
        >
          Remove
        </button>
      )}
    </div>
  );
}

export function CandidateForm({
  people,
  onChange,
  authorized,
  onAuthorize,
}: {
  people: Person[];
  onChange: (p: Person[]) => void;
  authorized: boolean;
  onAuthorize: (b: boolean) => void;
}) {
  const [bulk, setBulk] = useState(people.length > 1);
  const [sheet, setSheet] = useState<ImportSheet>();
  const [error, setError] = useState("");
  const [selected, select] = useState(0);
  const current = people[selected] ?? people[0];
  const index = people.indexOf(current);
  function replace(next: Person[], position = 0) {
    if (next.length > 100) {
      setError("Use up to 100 candidates per import.");
      return;
    }
    onChange(next.length ? next : [blankPerson()]);
    if (authorized) onAuthorize(false);
    select(position);
    setError("");
  }
  function edit(values: Partial<Person>) {
    replace(
      people.map((p) => (p === current ? { ...p, ...values } : p)),
      index,
    );
  }
  const existing = people.filter(({ id, ...p }) =>
    Object.values(p).some(Boolean),
  );
  async function readSheet(file: File) {
    try {
      if (file.size > 1048576) throw Error("Use a CSV smaller than 1 MB.");
      const parsed = parseSheet(await file.text());
      if (parsed.rows.length + existing.length > 100)
        throw Error("Keep each batch to 100 people or fewer.");
      setSheet(parsed);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const warning = people.map((p) => problem(p, people));
  return (
    <section className="col-span-full grid gap-4 min-w-0">
      <div className={styles.choices}>
        <button
          type="button"
          aria-pressed={!bulk}
          disabled={people.length > 1}
          onClick={() => {
            setBulk(false);
            setSheet(undefined);
          }}
        >
          <UserRound />
          One candidate
        </button>
        <button type="button" aria-pressed={bulk} onClick={() => setBulk(true)}>
          <Users />
          Bulk import
        </button>
      </div>
      {bulk && (
        <div className="grid gap-3">
          <div className="text-sm text-muted-foreground">
            Import a Forms export with one person per row, or select several
            résumés. Match PDFs by filename or email.{" "}
            <a
              className="underline text-primary"
              href="/interview-candidates.csv"
              download
            >
              CSV template
            </a>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className={styles.upload}>
              <Sheet size={17} />
              Import CSV
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readSheet(f);
                  e.target.value = "";
                }}
              />
            </label>
            <label className={styles.upload}>
              <FileText size={17} />
              Add PDFs
              <input
                type="file"
                multiple
                accept=".pdf,application/pdf"
                className="sr-only"
                disabled={!!sheet}
                onChange={(e) => {
                  if (e.target.files?.length)
                    replace(matchFiles(existing, Array.from(e.target.files)));
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {sheet && (
            <div className="grid gap-3 rounded-xl border bg-muted/40 p-4">
              <strong>Match columns · {sheet.rows.length} rows</strong>
              <div className="grid gap-3 sm:grid-cols-3">
                {columns.map((key) => (
                  <label htmlFor={key} className={styles.label} key={key}>
                    {headers[key]}
                    <NativeSelect
                      id={key}
                      className="w-full"
                      value={sheet.mapping[key] ?? ""}
                      onChange={(e) =>
                        setSheet({
                          ...sheet,
                          mapping: {
                            ...sheet.mapping,
                            [key]:
                              e.target.value === ""
                                ? undefined
                                : Number(e.target.value),
                          },
                        })
                      }
                    >
                      <NativeSelectOption value="">Skip</NativeSelectOption>
                      {sheet.head.map((h, i) => (
                        <NativeSelectOption key={String(i)} value={i}>
                          {h}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setSheet(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={existing.length + sheet.rows.length > 100}
                  onClick={() => {
                    replace(
                      [...existing, ...peopleFrom(sheet)],
                      existing.length,
                    );
                    setSheet(undefined);
                  }}
                >
                  Add {sheet.rows.length} rows
                </Button>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
      <div className={styles.peopleGrid}>
        {bulk && (
          <div className="min-w-0 flex flex-col gap-2">
            <div className="flex items-center justify-between text-sm font-medium">
              {people.length} candidates
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={people.length >= 100}
                onClick={() =>
                  replace([...people, blankPerson()], people.length)
                }
              >
                <Plus />
                Add
              </Button>
            </div>
            <div className={styles.roster}>
              {people.map((p, i) => (
                <button
                  key={p.id}
                  aria-pressed={p === current}
                  type="button"
                  onClick={() => select(i)}
                >
                  <span className="truncate">
                    {i + 1}. {p.name || p.email || "New candidate"}
                  </span>
                  {warning[i] ? (
                    <span className="text-xs">Check</span>
                  ) : (
                    <Check size={16} />
                  )}
                </button>
              ))}
            </div>
            {warning[index] && (
              <span className="text-xs text-muted-foreground">
                {warning[index]}
              </span>
            )}
          </div>
        )}
        <div className="grid gap-4 min-w-0 content-start">
          {bulk && (
            <div className="flex items-center justify-between">
              <strong>Candidate {index + 1}</strong>
              <Button
                variant="ghost"
                type="button"
                size="sm"
                onClick={() => replace(people.filter((p) => p !== current))}
              >
                <Trash2 />
                Remove
              </Button>
            </div>
          )}
          <div className={styles.pair}>
            <label htmlFor="person-name" className={styles.label}>
              Full name
              <Input
                id="person-name"
                value={current.name}
                placeholder="Priya Shah"
                maxLength={120}
                autoComplete="off"
                onChange={(e) => edit({ name: e.target.value })}
              />
            </label>
            <label htmlFor="person-email" className={styles.label}>
              Email address
              <Input
                id="person-email"
                value={current.email}
                placeholder="priya@example.com"
                inputMode="email"
                autoComplete="off"
                onChange={(e) => edit({ email: e.target.value })}
              />
            </label>
          </div>
          <div className={styles.pair}>
            <FileField
              label="Résumé"
              value={current.resume}
              onChange={(resume) => edit({ resume })}
            />
            <FileField
              label="LinkedIn PDF"
              optional
              value={current.profile}
              onChange={(profile) => edit({ profile })}
            />
          </div>
          <div className={styles.pair}>
            <label htmlFor="person-github" className={styles.label}>
              GitHub URL (optional)
              <Input
                id="person-github"
                placeholder="https://github.com/…"
                value={current.github}
                onChange={(e) => edit({ github: e.target.value.trim() })}
              />
            </label>
            <label htmlFor="person-linkedin" className={styles.label}>
              LinkedIn URL (optional)
              <Input
                id="person-linkedin"
                placeholder="https://linkedin.com/in/…"
                value={current.linkedin}
                onChange={(e) => edit({ linkedin: e.target.value.trim() })}
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Chakra reads public projects and commits through GitHub’s API.
            Upload a LinkedIn PDF to include work history. The LinkedIn URL
            stays available as a reference.
          </p>
        </div>
      </div>
      <label className="flex gap-3 text-sm rounded-xl bg-muted/60 p-3 items-start cursor-pointer">
        <input
          className="size-4 shrink-0 mt-0.5 accent-primary"
          type="checkbox"
          checked={authorized}
          onChange={(e) => onAuthorize(e.target.checked)}
        />
        I have permission from each candidate to process their documents and
        public GitHub work, including code excerpts, and send relevant text to
        OpenAI for interview personalization.
      </label>
    </section>
  );
}
