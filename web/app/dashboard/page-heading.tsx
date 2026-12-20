import { History, Moon, Plus, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { ShineButton } from "@/components/shine";
import { Button } from "@/components/ui/button";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import styles from "./dashboard.module.css";
import { useWorkspace } from "./workspace-context";

export function PageHeading({
  title,
  description,
  home,
  action = "form",
}: {
  title: ReactNode;
  description: string;
  home?: boolean;
  action?: "add" | "form" | null;
}) {
  const { isMobile, open } = useSidebar();
  const { dark, setDark, show } = useWorkspace();
  return (
    <header className={styles.workspaceHeading}>
      {(isMobile || !open) && <SidebarTrigger />}
      <div className="min-w-0 flex-1">
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {(home || action) && (
        <div className={styles.workspaceActions}>
          {home && (
            <>
              <Button
                variant="outline"
                size="icon-lg"
                aria-label={
                  dark ? "Switch to light mode" : "Switch to dark mode"
                }
                onClick={() => setDark(!dark)}
              >
                {dark ? <Sun /> : <Moon />}
              </Button>
              <Button
                variant="outline"
                size="icon-lg"
                aria-label="Recent activity"
                onClick={() => show({ type: "activity" })}
              >
                <History />
              </Button>
            </>
          )}
          {action && (
            <ShineButton onClick={() => show({ type: action })}>
              <Plus data-icon="inline-start" />
              {action === "add" ? "Invite candidates" : "Create interview"}
            </ShineButton>
          )}
        </div>
      )}
    </header>
  );
}
