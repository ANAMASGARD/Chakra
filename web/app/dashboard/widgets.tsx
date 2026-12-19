import { Ellipsis, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import styles from "./dashboard.module.css";

export function WidgetHeader({
  icon: Icon,
  title,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  actions: { label: string; run: () => void }[];
}) {
  return (
    <CardHeader>
      <CardTitle>
        <h2 className="flex items-center gap-2">
          <Icon size={19} aria-hidden />
          {title}
        </h2>
      </CardTitle>
      <CardAction>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${title} options`}
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>
              {actions.map((action) => (
                <DropdownMenuItem key={action.label} onClick={action.run}>
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </CardAction>
    </CardHeader>
  );
}

export function Metric({
  label,
  value,
  chip,
  detail,
  tone = "positive",
  onOpen,
}: {
  label: string;
  value: ReactNode;
  chip: string;
  detail: string;
  tone?: "positive" | "negative" | "neutral";
  onOpen?: () => void;
}) {
  return (
    <Card className={cn(styles.metric, "relative")}>
      <CardHeader>
        <CardTitle>{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <strong>{value}</strong>
        <span>
          <Badge variant="secondary" data-tone={tone}>
            {chip}
          </Badge>{" "}
          {detail}
        </span>
        {onOpen && (
          <Button
            variant="ghost"
            aria-label={`Open ${label}`}
            onClick={onOpen}
            className={styles.metricLink}
          />
        )}
      </CardContent>
    </Card>
  );
}

export function Takeaway({ children }: { children: ReactNode }) {
  return <p className={styles.takeaway}>{children}</p>;
}
