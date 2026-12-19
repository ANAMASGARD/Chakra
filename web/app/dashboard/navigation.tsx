import {
  AudioLines,
  ChartColumn,
  ContactRound,
  House,
  Search,
  Settings,
  Users,
  WandSparkles,
  X,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import styles from "./dashboard.module.css";
import nav from "./navigation.module.css";
import type { Candidate, Interview } from "./workspace";

const main = [
  { icon: House, label: "Dashboard", slug: "" },
  { icon: Users, label: "Candidates", slug: "candidates" },
  { icon: ContactRound, label: "Interviews", slug: "interviews" },
  { icon: ChartColumn, label: "Analytics", slug: "analytics" },
  { icon: WandSparkles, label: "Reviews", slug: "reviews" },
] as const;

const secondary = [
  { icon: Settings, label: "Settings", slug: "settings" },
] as const;

export function RecruiterSidebar({ openSearch }: { openSearch: () => void }) {
  const { isMobile, open, setOpenMobile } = useSidebar();
  const current = useSelectedLayoutSegment() ?? "";
  function close() {
    if (isMobile) setOpenMobile(false);
  }
  function menu(items: typeof main | typeof secondary) {
    return (
      <SidebarMenu>
        {items.map(({ icon: Icon, slug, label }) => (
          <SidebarMenuItem key={slug}>
            <SidebarMenuButton
              render={
                <Link href={slug ? `/dashboard/${slug}` : "/dashboard"} />
              }
              isActive={current === slug}
              aria-current={current === slug ? "page" : undefined}
              onClick={close}
            >
              <Icon aria-hidden /> <span>{label}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    );
  }
  return (
    <Sidebar variant="inset">
      <aside
        aria-label="Recruiter sidebar"
        className={cn(nav.sidebar, styles.sidebar)}
        inert={!isMobile && !open}
      >
        <SidebarHeader>
          <div className="flex items-center justify-between gap-3">
            <Link href="/" aria-label="Chakra home">
              <Image
                className={nav.logo}
                width={118}
                height={29}
                src="/landing/chakra.svg"
                alt="Chakra"
                loading="eager"
              />
            </Link>
            {isMobile ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close sidebar"
                onClick={close}
              >
                <X />
              </Button>
            ) : (
              <SidebarTrigger />
            )}
          </div>
          <Button
            className={nav.search}
            variant="ghost"
            aria-keyshortcuts="/ Control+k Meta+k"
            onClick={() => {
              close();
              openSearch();
            }}
          >
            <Search data-icon="inline-start" /> Search here...{" "}
            <kbd className="ml-auto">/</kbd>
          </Button>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <nav aria-label="Recruiter workspace">{menu(main)}</nav>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <nav aria-label="Workspace preferences">{menu(secondary)}</nav>
        </SidebarFooter>
      </aside>
    </Sidebar>
  );
}

export function SearchDialog({
  interviews,
  candidates,
  onInterview,
  onCandidate,
}: {
  interviews: Interview[];
  candidates: Candidate[];
  onInterview: (item: Interview) => void;
  onCandidate: (person: Candidate) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = (text: string) =>
    text.toLowerCase().includes(query.trim().toLowerCase());
  const items = interviews.filter((i) => matches(i.role));
  const people = candidates.filter((c) => matches(c.name));
  return (
    <DialogContent
      className={cn(styles.panel, "max-h-[85dvh] overflow-y-auto sm:max-w-md")}
    >
      <DialogHeader>
        <DialogTitle>Quick search</DialogTitle>
      </DialogHeader>
      <Input
        type="search"
        aria-label="Search interviews and candidates"
        placeholder="Search interviews and candidates"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {items.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs text-muted-foreground">Interviews</p>
          {items.map((i) => (
            <Button
              variant="ghost"
              key={i.id}
              className="min-w-0 justify-start"
              onClick={() => onInterview(i)}
            >
              <AudioLines data-icon="inline-start" />
              <span className="truncate">{i.role}</span>
            </Button>
          ))}
        </div>
      )}
      {people.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs text-muted-foreground">Candidates</p>
          {people.map((c) => (
            <Button
              variant="ghost"
              key={c.id}
              className="min-w-0 justify-start"
              onClick={() => onCandidate(c)}
            >
              <Users data-icon="inline-start" />
              <span className="truncate">{c.name}</span>
            </Button>
          ))}
        </div>
      )}
      {!items.length && !people.length && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No matching roles or candidates</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </DialogContent>
  );
}
