import { useAuth } from "@clerk/nextjs";
import { useCallback } from "react";
import type { Person } from "./imports";

export async function request<T>(
  path: string,
  body?: unknown,
  token?: string | null,
  signal?: AbortSignal,
): Promise<T> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers,
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Error(
      typeof data?.detail === "string"
        ? data.detail
        : "Cannot reach Chakra. Check the interview service and retry.",
    );
  return data;
}

export function useApi() {
  const { getToken } = useAuth();
  return useCallback(
    async <T>(path: string, body?: unknown) =>
      request<T>(path, body, await getToken()),
    [getToken],
  );
}

type Client = ReturnType<typeof useApi>;

export async function documentRef(api: Client, file: File | string) {
  if (!file) return undefined;
  if (typeof file === "string") return { url: file };
  const data = new FormData();
  data.set("file", file);
  const { id } = await api<{ id: string }>("uploads", data);
  return { upload: id };
}

export async function prepare(
  api: Client,
  people: Person[],
  progress: (label: string) => void,
) {
  const rows = [];
  for (let offset = 0; offset < people.length; offset += 3) {
    const batch = people.slice(offset, offset + 3);
    progress(`Preparing ${offset + batch.length} of ${people.length}…`);
    rows.push(
      ...(await Promise.all(
        batch.map(
          async ({ resume, profile, name, email, github, linkedin }) => {
            const [resumeRef, profileRef] = await Promise.all([
              documentRef(api, resume),
              documentRef(api, profile),
            ]);
            return {
              name,
              email,
              github,
              linkedin,
              authorized: true,
              authorizationVersion: 2,
              resume: resumeRef,
              profile: profileRef,
            };
          },
        ),
      )),
    );
  }
  return rows;
}
