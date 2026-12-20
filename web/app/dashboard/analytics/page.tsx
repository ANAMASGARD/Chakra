"use client";

import {
  ChartNoAxesCombined,
  ChartSpline,
  Network,
  UsersRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import {
  Area,
  Bar,
  ComposedChart,
  Line,
  ReferenceDot,
  XAxis,
  YAxis,
} from "recharts";
import { Gauge, type GaugeZone } from "@/components/charts/gauge";
import { Card, CardContent } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { TickBar } from "@/components/ui/tick-bar";
import { PageHeading } from "../page-heading";
import { VoiceStats } from "../report";
import { Metric, Takeaway, WidgetHeader } from "../widgets";
import { dailyActivity, formatDay, type Pipeline, percent } from "../workspace";
import { useWorkspace } from "../workspace-context";
import s from "./analytics.module.css";

const series = {
  invited: { label: "Candidates added", color: "var(--chart-1)" },
  completed: { label: "Completed", color: "var(--chart-1)" },
  average: { label: "Average minutes", color: "var(--chart-1)" },
};

function TrendCard({ duration = false }: { duration?: boolean }) {
  const { today, candidates } = useWorkspace();
  const [days, setDays] = useState(duration ? 14 : 7);
  const id = useId();
  const data = dailyActivity(candidates, today, days).map((row) => ({
    ...row,
    band: [
      Math.min(row.invited, row.completed),
      Math.max(row.invited, row.completed),
    ],
  }));
  const completed = data.reduce((sum, row) => sum + row.completed, 0);
  const invited = data.reduce((sum, row) => sum + row.invited, 0);
  const peak = data.reduce((max, row) =>
    row.completed > max.completed ? row : max,
  );
  const middle = data[Math.floor(days / 2)];
  const dot = {
    r: 3.5,
    fill: "var(--chart-1)",
    stroke: "var(--card)",
    strokeWidth: 1.5,
  };
  return (
    <Card>
      <WidgetHeader
        icon={duration ? ChartSpline : Network}
        title={
          duration ? "Interview volume and duration" : "Interviews over time"
        }
        actions={[7, 14].map((n) => ({
          label: `Last ${n} days`,
          run: () => setDays(n),
        }))}
      />
      <CardContent className={s.trend}>
        <div className={s.legend}>
          <span>{duration ? "Completed" : "Added"}</span>
          <span>{duration ? "Avg. minutes" : "Completed"}</span>
          <span>Last {days} days</span>
        </div>
        <ChartContainer config={series} className="aspect-auto w-full">
          <ComposedChart
            data={data}
            accessibilityLayer
            margin={{ left: 20, right: 18, top: 16, bottom: 0 }}
          >
            <defs>
              <pattern
                id={id}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(38)"
              >
                <rect width="6" height="6" fill="var(--plot-tint)" />
                <path
                  d="M0 0V6"
                  stroke="var(--chart-1)"
                  strokeOpacity=".20"
                  strokeWidth="1.6"
                />
              </pattern>
              <pattern
                id={`${id}-stripes`}
                width="6"
                height="1"
                patternUnits="userSpaceOnUse"
              >
                <rect
                  width="4"
                  height="1"
                  fill="var(--chart-1)"
                  opacity=".44"
                />
              </pattern>
            </defs>
            <XAxis
              tick={{ fill: "var(--muted-foreground)" }}
              dataKey="label"
              axisLine={false}
              tickLine={false}
              tickMargin={10}
              minTickGap={14}
              interval={
                days === 14 ? "preserveStartEnd" : "equidistantPreserveStart"
              }
            />
            <YAxis hide domain={[0, "dataMax"]} allowDecimals={false} />
            {duration && (
              <YAxis hide yAxisId="time" domain={[0, "dataMax + 8"]} />
            )}
            <ChartTooltip
              cursor={{
                stroke: "var(--chart-1)",
                strokeDasharray: "3 3",
                fill: "var(--plot-tint)",
              }}
              content={<ChartTooltipContent />}
            />
            {!duration && (
              <Area
                dataKey="band"
                fill={`url(#${id})`}
                fillOpacity={1}
                stroke="none"
                type="linear"
                isAnimationActive={false}
                tooltipType="none"
                activeDot={false}
              />
            )}
            {duration ? (
              <Bar
                dataKey="completed"
                fill={`url(#${id}-stripes)`}
                background={{ fill: `url(#${id}-stripes)`, fillOpacity: 0.08 }}
                barSize={days === 14 ? 26 : 39}
                radius={[3, 3, 0, 0]}
                activeBar={{ fill: "var(--chart-1)" }}
                isAnimationActive={false}
              />
            ) : (
              <Line
                dataKey="invited"
                stroke="var(--chart-1)"
                strokeOpacity={0.36}
                strokeWidth={1}
                dot={dot}
                isAnimationActive={false}
              />
            )}
            {duration ? (
              <Line
                dataKey="average"
                stroke="var(--chart-1)"
                yAxisId="time"
                dot={false}
                strokeWidth={1.6}
                connectNulls
                type="monotone"
                isAnimationActive={false}
              />
            ) : (
              <Line
                dataKey="completed"
                stroke="var(--chart-1)"
                strokeOpacity={0.68}
                dot={dot}
                isAnimationActive={false}
              />
            )}
            {!duration && middle.completed > 0 && (
              <ReferenceDot
                x={middle.label}
                y={(middle.invited + middle.completed) / 2}
                shape={({ cx, cy }) => (
                  <g className={s.label} transform={`translate(${cx}, ${cy})`}>
                    <rect
                      x="-26"
                      y="-11"
                      rx="11"
                      width="52"
                      height="22"
                      fill="var(--selection)"
                    />
                    <text
                      fill="white"
                      textAnchor="middle"
                      y="4"
                      fontWeight={550}
                      fontSize="11"
                    >
                      {middle.completed} done
                    </text>
                  </g>
                )}
              />
            )}
          </ComposedChart>
        </ChartContainer>
        <Takeaway>
          {duration
            ? completed
              ? `The busiest day was ${peak.label}, with ${peak.completed} completed interviews${peak.average ? ` averaging ${peak.average} minutes` : ""}.`
              : "No interviews were completed in this period."
            : `${invited} candidates were added and ${completed} interviews were completed in the last ${days} days.`}
        </Takeaway>
      </CardContent>
    </Card>
  );
}

function Conversion() {
  const { pipeline, show, today, candidates } = useWorkspace();
  const first = candidates
    .map((person) => person.invitedAt.slice(0, 10))
    .sort()[0];
  const { advanced, reviewed } = pipeline;
  return (
    <Card>
      <WidgetHeader
        icon={UsersRound}
        title="Candidate conversion"
        actions={[
          { label: "See all stages", run: () => show({ type: "pipeline" }) },
        ]}
      />
      <CardContent className={s.conversion}>
        <dl>
          {pipeline.stages.map((stage) => (
            <div key={stage.name}>
              <dt>{stage.name}</dt>
              <dd>{stage.value}</dd>
            </div>
          ))}
        </dl>
        <div className={s.track}>
          <TickBar
            aria-label="Share of reviewed candidates who advanced"
            value={advanced}
            max={reviewed || 1}
            segments={60}
            trackColor="var(--border)"
          />
          <span style={{ width: `${percent(advanced, reviewed)}%` }} />
        </div>
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{first && formatDay(first)}</span>
          <span>{formatDay(today)}</span>
        </div>
        <Takeaway>
          {reviewed
            ? `Recruiters advanced ${advanced} of ${reviewed} reviewed candidates (${percent(advanced, reviewed).toFixed(1)}%).`
            : "No interviews reviewed yet."}
        </Takeaway>
      </CardContent>
    </Card>
  );
}

function Completion({ pipeline }: { pipeline: Pipeline }) {
  const router = useRouter();
  const { invited, completed, segments } = pipeline;
  let end = 0;
  const zones: GaugeZone[] = segments
    .filter((segment) => segment.value > 0)
    .map((segment) => {
      const from = end;
      end += percent(segment.value, invited);
      return { from, to: end, color: segment.color };
    });
  return (
    <Card>
      <WidgetHeader
        icon={ChartNoAxesCombined}
        title="Interview status breakdown"
        actions={[
          {
            label: "View candidates",
            run: () => router.push("/dashboard/candidates"),
          },
          {
            label: "Check reviews",
            run: () => router.push("/dashboard/reviews"),
          },
        ]}
      />
      <CardContent className={s.breakdown}>
        <dl>
          {segments.map((segment) => (
            <div key={segment.name}>
              <dt>{segment.name}</dt>
              <dd>
                <span style={{ background: segment.color }} />
                {percent(segment.value, invited).toFixed(1)}%
              </dd>
            </div>
          ))}
        </dl>
        <div className={s.dial}>
          <div aria-hidden className={s.gauge}>
            <Gauge
              arcStyle="solid"
              arcThickness={0.018}
              startAngle={202}
              endAngle={338}
              minWidth={0}
              value={invited ? 100 : 0}
              zones={zones}
              zoneDisplay="fill"
              activeFill="transparent"
              inactiveFill="var(--border)"
            />
          </div>
          <div className={s.center}>
            Completion rate
            <strong>
              {invited ? `${percent(completed, invited).toFixed(2)}%` : "—"}
            </strong>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Analytics() {
  const { pipeline, candidates } = useWorkspace();
  const router = useRouter();
  const { invited, started, completed, reviewed, pending, advanced } = pipeline;
  const durations = candidates.flatMap((c) =>
    c.minutes != null ? [c.minutes] : [],
  );
  const avg = durations.length
    ? Math.round(durations.reduce((sum, v) => sum + v, 0) / durations.length)
    : 0;
  return (
    <>
      <PageHeading
        title="Hiring Analytics Dashboard"
        description="Understand your interview performance."
      />
      <div className={s.metrics}>
        <Metric
          label="Interviews completed"
          value={completed}
          chip={`${percent(completed, invited).toFixed(0)}%`}
          detail="of candidates"
          onOpen={() => router.push("/dashboard/interviews")}
        />
        <Metric
          label="Average duration"
          value={avg ? `${avg} min` : "—"}
          chip={String(durations.length)}
          detail="calls"
          tone="neutral"
        />
        <Metric
          label="Pending reviews"
          value={pending}
          chip={String(started - completed)}
          detail="in progress"
          tone="negative"
          onOpen={() => router.push("/dashboard/reviews")}
        />
        <Metric
          label="Candidates advanced"
          value={advanced}
          chip={`${percent(advanced, reviewed).toFixed(0)}%`}
          detail="of reviews"
          onOpen={() => router.push("/dashboard/candidates?stage=Advanced")}
        />
      </div>
      <VoiceStats />
      <div className={s.charts}>
        <TrendCard />
        <TrendCard duration />
        <Conversion />
        <Completion pipeline={pipeline} />
      </div>
    </>
  );
}
