import {
  Archive,
  ArchiveRestore,
  Braces,
  ChartColumn,
  Clock3,
  CodeXml,
  Copy,
  Database,
  Ellipsis,
  Layers,
  Pause,
  Pencil,
  PenTool,
  Pin,
  PinOff,
  Play,
  Send,
  Smartphone,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import styles from "./dashboard.module.css";
import type { Candidate, Interview } from "./workspace";

const symbols = {
  frontend: CodeXml,
  design: PenTool,
  backend: Database,
  data: ChartColumn,
  mobile: Smartphone,
  platform: Layers,
};

function RoleIcon({ id }: { id: string }) {
  const Icon = symbols[id as keyof typeof symbols] ?? Braces;
  return (
    <span aria-hidden className={styles.roleIcon} data-role={id}>
      <Icon size={17} />
    </span>
  );
}

export type InterviewAction =
  | "share"
  | "edit"
  | "duplicate"
  | "toggle"
  | "archive"
  | "pin"
  | "candidates";
type Manage = (action: InterviewAction, interview: Interview) => void;

function InterviewMenu({ item, manage }: { item: Interview; manage: Manage }) {
  const archived = item.status === "Archived";
  const active = item.status === "Active";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Manage ${item.role}`}
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuGroup>
          {active && (
            <DropdownMenuItem onClick={() => manage("share", item)}>
              <Send />
              Invite candidates
            </DropdownMenuItem>
          )}
          {!archived && (
            <DropdownMenuItem onClick={() => manage("edit", item)}>
              <Pencil />
              Edit interview
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => manage("candidates", item)}>
            <Users />
            View candidates
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => manage("duplicate", item)}>
            <Copy />
            Duplicate as draft
          </DropdownMenuItem>
          {!archived && (
            <DropdownMenuItem onClick={() => manage("pin", item)}>
              {item.pinned ? <PinOff /> : <Pin />}
              {item.pinned ? "Unpin" : "Pin to top"}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {!archived && (
            <DropdownMenuItem onClick={() => manage("toggle", item)}>
              {active ? <Pause /> : <Play />}
              {active
                ? "Pause"
                : item.status === "Draft"
                  ? "Activate"
                  : "Resume"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => manage("archive", item)}>
            {archived ? <ArchiveRestore /> : <Archive />}
            {archived ? "Restore as draft" : "Archive"}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function InterviewList({
  interviews,
  candidates,
  manage,
}: {
  interviews: Interview[];
  candidates: Candidate[];
  manage: Manage;
}) {
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const matches = interviews.filter(
    (item) =>
      (filter === "All"
        ? item.status !== "Archived"
        : item.status === filter) &&
      item.role.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const visible = matches.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>All interviews</CardTitle>
        <CardAction>
          <Input
            type="search"
            placeholder="Find a role"
            aria-label="Find a role"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-32 sm:w-56"
          />
        </CardAction>
      </CardHeader>

      <Tabs
        value={filter}
        onValueChange={(v) => setFilter(String(v))}
        className="overflow-x-auto px-5 pb-1"
      >
        <TabsList aria-label="Interview status">
          {["All", "Active", "Draft", "Paused", "Archived"].map((s) => (
            <TabsTrigger key={s} value={s}>
              {s}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <CardContent className="min-w-0">
        {visible.length ? (
          <Table aria-label="Interviews" className={styles.interviewList}>
            <TableHeader>
              <TableRow>
                <TableHead>Role</TableHead>
                <TableHead className="hidden sm:table-cell">Duration</TableHead>
                <TableHead className="hidden sm:table-cell">
                  Candidates
                </TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-8">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((item) => {
                const count = candidates.filter(
                  (candidate) => candidate.interviewId === item.id,
                ).length;
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <RoleIcon id={item.id} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            {item.pinned && (
                              <Pin
                                size={13}
                                className="hidden shrink-0 text-muted-foreground sm:block"
                                aria-label="Pinned"
                              />
                            )}
                            <Button
                              variant="link"
                              className={styles.roleName}
                              onClick={() =>
                                manage(
                                  item.status === "Archived"
                                    ? "candidates"
                                    : "edit",
                                  item,
                                )
                              }
                            >
                              {item.role}
                            </Button>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {item.mode === "personalized"
                              ? "Personalized"
                              : "General"}
                            <span className="sm:hidden">
                              {" "}
                              · {item.duration} min · {count} candidates
                            </span>
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <Clock3 size={14} />
                        {item.duration} min
                      </span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${count} candidates for ${item.role}`}
                        onClick={() => manage("candidates", item)}
                      >
                        {count}
                      </Button>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" data-status={item.status}>
                        {item.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {item.status === "Active" && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="rounded-full"
                            aria-label={`Invite candidates to ${item.role}`}
                            onClick={() => manage("share", item)}
                          >
                            <Send />
                            <span className="hidden md:inline">Invite</span>
                          </Button>
                        )}
                        <InterviewMenu item={item} manage={manage} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No matching interviews</EmptyTitle>
              <EmptyDescription>
                Try another role title or status.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </CardContent>
    </Card>
  );
}
