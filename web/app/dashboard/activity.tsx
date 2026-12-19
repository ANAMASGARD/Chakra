import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import styles from "./dashboard.module.css";
import type { Activity, Pipeline } from "./workspace";
import { percent } from "./workspace";

const labels = {
  completed: "Interview",
  review: "Review",
  invited: "Invitation",
  interview: "Update",
};

export function ActivityList({ entries }: { entries: Activity[] }) {
  return (
    <ul className="divide-y">
      {entries.map((entry, index) => (
        <li
          key={entry.text + entry.time + String(index)}
          className="grid gap-2 py-4 first:pt-0 last:pb-0"
        >
          <div className="flex items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className={styles.activityTag}
              data-kind={entry.type}
            >
              {labels[entry.type]}
            </Badge>
            <span className="text-xs text-muted-foreground">{entry.time}</span>
          </div>
          <p className="text-sm font-medium wrap-anywhere">{entry.text}</p>
        </li>
      ))}
      {!entries.length && (
        <li className="text-sm text-muted-foreground">No recent activity.</li>
      )}
    </ul>
  );
}

export function PipelineDetails({
  pipeline,
  onOpen,
}: {
  pipeline: Pipeline;
  onOpen: () => void;
}) {
  return (
    <DialogContent className={cn(styles.panel, "sm:max-w-md")}>
      <DialogHeader>
        <DialogTitle>Interview conversion</DialogTitle>
        <DialogDescription>
          How many candidates reached each step from the previous one.
        </DialogDescription>
      </DialogHeader>
      <dl className="divide-y">
        {pipeline.stages.map((stage, index) => {
          const previous = pipeline.stages[index - 1]?.value;
          return (
            <div key={stage.name} className="flex items-center gap-3 py-3">
              <dt className="flex-1">{stage.name}</dt>
              <dd className="tabular-nums font-medium">{stage.value}</dd>
              <dd className="w-16 text-right tabular-nums text-muted-foreground">
                {previous
                  ? `${percent(stage.value, previous).toFixed(1)}%`
                  : "—"}
              </dd>
            </div>
          );
        })}
      </dl>
      <DialogFooter>
        <Button onClick={onOpen}>View candidates</Button>
      </DialogFooter>
    </DialogContent>
  );
}
