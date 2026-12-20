import { useUser } from "@clerk/nextjs";
import {
  CalendarClock,
  ChartColumn,
  ChartSpline,
  Mic,
  Network,
  WandSparkles,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DistributionBar } from "@/components/ui/distribution-bar";
import { FunnelChart } from "@/components/ui/funnel-chart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ActivityList } from "./activity";
import { CandidateAvatar } from "./candidate-avatar";
import s from "./overview.module.css";
import { PageHeading } from "./page-heading";
import { Metric, Takeaway, WidgetHeader } from "./widgets";
import { formatDay, offsetDay, percent } from "./workspace";
import { useWorkspace } from "./workspace-context";

function ReviewPicks() {
  const { candidates, roles, openCandidate } = useWorkspace();
  const picks = candidates
    .filter((c) => c.status === "Review needed" && c.evaluation)
    .sort((a, b) => (b.evaluation?.score ?? 0) - (a.evaluation?.score ?? 0))
    .slice(0, 3);
  return (
    <Card className={s.picks}>
      <CardHeader>
        <Badge variant="secondary">
          <WandSparkles data-icon="inline-start" /> Reviews
        </Badge>
        <CardTitle>
          <h2 className="text-balance">
            {picks.length
              ? picks.length === 1
                ? "One score awaiting your review"
                : `Top ${picks.length} rubric scores ready for review`
              : "No scores waiting for review"}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2.5">
        {picks.map((person, index) => (
          <Button
            key={person.id}
            variant="ghost"
            className={s.person}
            onClick={() => openCandidate(person)}
          >
            <CandidateAvatar person={person} />
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate font-semibold">
                {person.name}
              </span>
              <span className="block truncate text-xs font-normal text-muted-foreground">
                {roles.get(person.interviewId)?.role}
              </span>
            </span>
            <strong>{person.evaluation?.score}/5</strong>
            <span className={s.rank}>{index + 1}</span>
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

function Schedule() {
  const { today, candidates, roles, openCandidate } = useWorkspace();
  const router = useRouter();
  const slots = candidates
    .filter((c) => c.scheduledAt && c.status === "Invited")
    .sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""));
  const next =
    slots
      .find((c) => (c.scheduledAt ?? "") >= today)
      ?.scheduledAt?.slice(0, 10) ?? today;
  const [selected, setSelected] = useState(next);
  const days = Array.from({ length: 7 }, (_, i) => offsetDay(today, i - 1));
  const meetings = slots.filter((c) => c.scheduledAt?.startsWith(selected));
  return (
    <Card className={s.schedule}>
      <WidgetHeader
        icon={CalendarClock}
        title="Upcoming interviews"
        actions={[
          {
            label: "View all interviews",
            run: () => router.push("/dashboard/interviews"),
          },
          { label: "Show today", run: () => setSelected(today) },
        ]}
      />
      <ToggleGroup
        className={s.week}
        aria-label="Interview dates"
        value={[selected]}
        onValueChange={(v) => {
          if (v[0]) setSelected(v[0]);
        }}
      >
        {days.map((day) => (
          <ToggleGroupItem
            key={day}
            value={day}
            title={formatDay(day, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          >
            <span>{formatDay(day, { weekday: "narrow" })}</span>
            {Number(day.slice(-2))}
            <span className="sr-only">
              {formatDay(day, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <CardContent className="divide-y">
        {meetings.map((person, i) => (
          <Button
            variant="ghost"
            key={person.id}
            className={s.slot}
            onClick={() => openCandidate(person)}
          >
            <span
              className="min-w-0 flex-1 text-left"
              style={{ borderColor: `var(--chart-${((i + 1) % 4) + 1})` }}
            >
              <span className="block truncate font-medium">{person.name}</span>
              <span className="block truncate text-xs font-normal text-muted-foreground">
                {person.scheduledAt?.slice(11, 16)} ·{" "}
                {roles.get(person.interviewId)?.role}
              </span>
            </span>
            <Mic data-icon="inline-end" />
          </Button>
        ))}
        {!meetings.length && (
          <p className="pt-4 text-sm text-muted-foreground">
            No interviews on {formatDay(selected)}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Progress() {
  const { pipeline, show } = useWorkspace();
  const [stage, setStage] = useState(1);
  const router = useRouter();
  return (
    <Card className={s.progress}>
      <WidgetHeader
        icon={ChartColumn}
        title="Interview progress"
        actions={[
          {
            label: "Open analytics",
            run: () => router.push("/dashboard/analytics"),
          },
          {
            label: "Review conversions",
            run: () => show({ type: "pipeline" }),
          },
        ]}
      />
      <CardContent>
        <div className={s.chart}>
          <div aria-hidden className={s.scale}>
            {[1, 0.75, 0.5, 0.25, 0].map((r) => (
              <span key={r}>{Math.round(pipeline.invited * r)}</span>
            ))}
          </div>
          <FunnelChart
            steps={pipeline.stages}
            activeIndex={stage}
            onActiveIndexChange={setStage}
            className={s.funnel}
          />
        </div>
        <div className={s.prompt}>
          <div>
            <span className="flex items-center gap-2 text-muted-foreground">
              <WandSparkles size={16} /> Pipeline insight
            </span>
            <p>
              {pipeline.invited ? (
                <>
                  {pipeline.invited - pipeline.started} candidates haven’t
                  started their <strong>interview</strong> yet.
                </>
              ) : (
                "No invitations yet."
              )}
            </p>
          </div>
          <Button onClick={() => show({ type: "pipeline" })}>
            <WandSparkles data-icon="inline-start" /> Analyze drop-off
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function Overview() {
  const router = useRouter();
  const { user } = useUser();
  const { interviews, pipeline, activity, show } = useWorkspace();
  const { invited, completed, pending, reviewed, started } = pipeline;
  const active = interviews.filter((i) => i.status === "Active").length;
  const drafts = interviews.filter((i) => i.status === "Draft").length;
  const candidates = () => router.push("/dashboard/candidates");
  const reviews = () => router.push("/dashboard/reviews");
  const recent = () => show({ type: "activity" });
  return (
    <>
      <PageHeading
        home
        title={
          <>
            Welcome back{user?.firstName && `, ${user.firstName}`}{" "}
            <span aria-hidden>👋</span>
          </>
        }
        description={
          pending
            ? `You have ${pending} ${pending === 1 ? "interview" : "interviews"} ready for review.`
            : "You’re all caught up on reviews."
        }
      />
      <div className={s.overview}>
        <div className={s.left}>
          <ReviewPicks />
          <Schedule />
        </div>
        <div className={s.right}>
          <div className={s.metrics}>
            <Metric
              label="Active interviews"
              value={active}
              chip={String(drafts)}
              detail={drafts === 1 ? "draft" : "drafts"}
              onOpen={() => router.push("/dashboard/interviews")}
            />
            <Metric
              label="Candidates in pipeline"
              value={invited}
              chip={String(started - completed)}
              detail="in progress"
              tone="negative"
              onOpen={candidates}
            />
            <Metric
              label="Completed interviews"
              value={completed}
              chip={String(pending)}
              detail="to review"
              onOpen={reviews}
            />
          </div>
          <Progress />
          <div className={s.bottom}>
            <Card>
              <WidgetHeader
                icon={Network}
                title="Interview status"
                actions={[
                  { label: "View candidates", run: candidates },
                  { label: "Open reviews", run: reviews },
                ]}
              />
              <CardContent className="grid gap-5">
                <dl className={s.totals}>
                  <div>
                    <dt>Completed</dt>
                    <dd>{completed}</dd>
                  </div>
                  <div>
                    <dt>Reviewed</dt>
                    <dd>{reviewed}</dd>
                  </div>
                </dl>
                <DistributionBar
                  segments={pipeline.segments}
                  showLegend={false}
                  className={s.distribution}
                />
                <Takeaway>
                  {completed
                    ? `Your team reviewed ${percent(reviewed, completed).toFixed(0)}% of completed interviews.`
                    : "No interviews completed yet."}
                </Takeaway>
              </CardContent>
            </Card>
            <Card>
              <WidgetHeader
                icon={ChartSpline}
                title="Recent activity"
                actions={[{ label: "View all activity", run: recent }]}
              />
              <CardContent>
                <ActivityList entries={activity.slice(0, 2)} />
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
