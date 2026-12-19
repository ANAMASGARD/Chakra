"use client";

import { UserButton, useUser } from "@clerk/nextjs";
import { Moon, Sun } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PageHeading } from "../page-heading";
import { useWorkspace } from "../workspace-context";

export default function Settings() {
  const { user } = useUser();
  const { dark, setDark } = useWorkspace();
  return (
    <>
      <PageHeading
        title="Settings"
        description="Manage your recruiter profile and workspace appearance."
        action={null}
      />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Recruiter profile</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <UserButton appearance={{ elements: { avatarBox: "size-10" } }} />
          <span className="truncate font-medium">
            {user?.fullName || user?.username || "My account"}
          </span>
        </CardContent>
      </Card>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
        </CardHeader>
        <CardContent>
          <ToggleGroup
            aria-label="Appearance"
            variant="outline"
            value={[dark ? "dark" : "light"]}
            onValueChange={(values) => {
              if (values.length) setDark(values[0] === "dark");
            }}
          >
            <ToggleGroupItem value="light">
              <Sun />
              Light
            </ToggleGroupItem>
            <ToggleGroupItem value="dark">
              <Moon />
              Dark
            </ToggleGroupItem>
          </ToggleGroup>
        </CardContent>
      </Card>
    </>
  );
}
