"use client";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ListFilter,
  WandSparkles,
  X,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { CandidateCard } from "../candidates";
import { PageHeading } from "../page-heading";
import type { Candidate, Interview } from "../workspace";
import { useWorkspace } from "../workspace-context";
import s from "./candidates.module.css";

const pageSize = 6;
const stages: Candidate["status"][] = [
  "Ready",
  "Registered",
  "Processing",
  "Needs attention",
  "Expired",
  "Invited",
  "In progress",
  "Review needed",
  "Reviewed",
  "Advanced",
  "Rejected",
  "Incomplete",
];

function exportList(rows: Candidate[], roles: Map<string, Interview>) {
  const csv = [
    ["Name", "Role", "Stage", "Source", "Rubric score (1–5)"],
    ...rows.map((person) => [
      person.name,
      roles.get(person.interviewId)?.role ?? "",
      person.status,
      person.source,
      String(person.evaluation?.score ?? ""),
    ]),
  ]
    .map((row) =>
      row
        .map((field) => {
          const safe = /^[\s]*[=+@-]/.test(field) ? `'${field}` : field;
          return `"${safe.replaceAll('"', '""')}"`;
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8;" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "chakra-candidates.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CandidatesPage() {
  const { candidates } = useWorkspace();
  const params = useSearchParams();
  const role = params.get("role") ?? "";
  const stage = stages.find((s) => s === params.get("stage")) ?? "";
  return (
    <Pipeline
      key={`${role}:${stage}:${candidates.length}`}
      initialRole={role}
      initialStage={stage}
    />
  );
}

function Pipeline({
  initialRole,
  initialStage,
}: {
  initialRole: string;
  initialStage: string;
}) {
  const { candidates, roles, openCandidate, interviews } = useWorkspace();
  const router = useRouter();
  const [expanded, setExpanded] = useState(
    Boolean(initialRole || initialStage),
  );
  const [search, setSearch] = useState("");
  const [role, setRole] = useState(initialRole);
  const [stage, setStage] = useState(initialStage);
  const [sorted, setSorted] = useState(false);
  const [page, setPage] = useState(0);
  const filtered = candidates.filter(
    (c) =>
      (!stage || c.status === stage) &&
      (!role || c.interviewId === role) &&
      `${c.name} ${roles.get(c.interviewId)?.role}`
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
  );
  if (sorted)
    filtered.sort(
      (a, b) => (b.evaluation?.score ?? -1) - (a.evaluation?.score ?? -1),
    );
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1),
  );
  const start = current * pageSize;
  const count = [search, stage, role].filter(Boolean).length;
  function reset() {
    setPage(0);
    setSearch("");
    setStage("");
    setRole("");
    if (initialRole || initialStage) router.replace("/dashboard/candidates");
  }
  return (
    <>
      <PageHeading
        title="Candidate Pipeline"
        description="Review rubric scores and the interview answers behind them."
        action="add"
      />
      <div className={s.toolbar}>
        <Button
          variant="outline"
          aria-controls="candidate-filters"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ListFilter data-icon="inline-start" /> Filter
          {count > 0 && ` (${count})`}
        </Button>
        <div className="flex items-center gap-2">
          <Button
            size="icon-lg"
            variant="outline"
            disabled={!filtered.length}
            aria-label="Export candidates as CSV"
            title="Export candidates as CSV"
            onClick={() => exportList(filtered, roles)}
          >
            <ExternalLink />
          </Button>
          <Button
            variant="outline"
            aria-pressed={sorted}
            onClick={() => {
              setPage(0);
              setSorted(!sorted);
            }}
          >
            <WandSparkles data-icon="inline-start" />{" "}
            {sorted ? "Highest score first" : "Sort by score"}
          </Button>
        </div>
      </div>
      <div id="candidate-filters" hidden={!expanded} className={s.filters}>
        <Field>
          <FieldLabel htmlFor="name-search">Search</FieldLabel>
          <Input
            id="name-search"
            type="search"
            value={search}
            placeholder="Find a candidate or role"
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="role-filter">Role</FieldLabel>
          <NativeSelect
            className="w-full"
            id="role-filter"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(0);
            }}
          >
            <NativeSelectOption value="">All roles</NativeSelectOption>
            {interviews.map((i) => (
              <NativeSelectOption key={i.id} value={i.id}>
                {i.role}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="stage-filter">Stage</FieldLabel>
          <NativeSelect
            className="w-full"
            id="stage-filter"
            value={stage}
            onChange={(e) => {
              setStage(e.target.value);
              setPage(0);
            }}
          >
            <NativeSelectOption value="">All stages</NativeSelectOption>
            {stages.map((status) => (
              <NativeSelectOption key={status}>{status}</NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button variant="ghost" onClick={reset}>
          <X data-icon="inline-start" />
          Clear filters
        </Button>
      </div>
      {filtered.length ? (
        <div className={s.grid}>
          {filtered.slice(start, start + pageSize).map((c) => (
            <CandidateCard
              key={c.id}
              person={c}
              role={roles.get(c.interviewId)?.role}
              onOpen={() => openCandidate(c)}
            />
          ))}
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No matching candidates</EmptyTitle>
            <EmptyDescription>
              Try another name, role or stage.
            </EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={reset}>
            Clear filters
          </Button>
        </Empty>
      )}
      {filtered.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <span aria-live="polite" className="text-sm text-muted-foreground">
            {start + 1}–{Math.min(filtered.length, start + pageSize)} of{" "}
            {filtered.length} candidates
          </span>
          <div className="flex gap-1.5">
            <Button
              variant="outline"
              size="icon-lg"
              aria-label="Previous page"
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon-lg"
              aria-label="Next page"
              disabled={start + pageSize >= filtered.length}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
