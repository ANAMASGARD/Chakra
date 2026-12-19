"use client";

import { type CSSProperties, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface FunnelStep {
  name: string;
  value: number;
}

interface FunnelChartProps {
  steps: FunnelStep[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  className?: string;
}

// Dashboardcn's sharp flow, aligned to a zero baseline with interactive
// columns. Each column includes the connection to the following stage.
export function FunnelChart({
  steps,
  activeIndex,
  onActiveIndexChange,
  className,
}: FunnelChartProps) {
  const [hover, setHover] = useState<number>();
  const first = steps[0]?.value ?? 0;
  const stages = steps.map((step) => ({
    ...step,
    share: first ? Math.min(1, Math.max(0, step.value / first)) : 0,
  }));
  const selected = hover ?? activeIndex;
  const current = stages[selected];
  if (!current) return null;
  const previous = stages[selected - 1] ?? current;
  const ratio = previous.value ? current.value / previous.value : 0;

  return (
    <div className={cn("relative", className)} data-slot="funnel-chart">
      <div data-slot="funnel-flow" className="flex">
        {stages.map((stage, index) => {
          const next = stages[index + 1];
          const top = (1 - stage.share) * 100;
          const end = next ? (1 - next.share) * 100 : top;
          return (
            <Button
              key={stage.name}
              variant="ghost"
              data-slot="funnel-stage"
              aria-pressed={activeIndex === index}
              data-active={selected === index}
              onClick={() => onActiveIndexChange(index)}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setHover(index);
              }}
              onPointerLeave={() => setHover(undefined)}
              onFocus={() => setHover(index)}
              onBlur={() => setHover(undefined)}
            >
              <span>{stage.name}</span>
              <strong>{formatNumber(stage.value)}</strong>
              <span
                aria-hidden="true"
                data-slot="funnel-fill"
                style={
                  { "--fill-height": `${stage.share * 100}%` } as CSSProperties
                }
              >
                <span
                  style={{
                    clipPath: `polygon(0 ${top}%, 81% ${top}%, 100% ${end}%, 100% 100%, 0 100%)`,
                  }}
                />
                {stage.value > 0 && (
                  <i style={{ bottom: `${stage.share * 100}%` }} />
                )}
              </span>
            </Button>
          );
        })}
      </div>
      <div
        data-slot="funnel-summary"
        style={
          {
            "--marker-x": `${(100 * selected) / stages.length}%`,
            "--marker-offset": Math.min(0.62, 1 - current.share),
          } as CSSProperties
        }
      >
        <strong>
          {current.value} {current.name.toLowerCase()}
        </strong>
        {selected > 0 && previous.value > 0 ? (
          <>
            {" "}
            ·{" "}
            {formatNumber(ratio, {
              format: "percent",
              maximumFractionDigits: 0,
            })}{" "}
            of {previous.name.toLowerCase()}
          </>
        ) : null}
      </div>
    </div>
  );
}
