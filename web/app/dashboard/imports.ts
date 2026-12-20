import Papa from "papaparse";

export type Person = {
  id: string;
  name: string;
  email: string;
  github: string;
  linkedin: string;
  resume: File | string;
  profile: File | string;
};

export function blankPerson(): Person {
  return {
    id: crypto.randomUUID(),
    name: "",
    email: "",
    github: "",
    linkedin: "",
    resume: "",
    profile: "",
  };
}

const fields = {
  email: /email|e mail/,
  profile: /linked ?in.*\b(pdf|file|upload)\b|upload.*linked ?in/,
  github: /github/,
  linkedin: /linkedin|linked in/,
  resume: /resume|résumé|curriculum vitae|\bcv\b/,
  name: /full name|candidate name|your name|^name$/,
};
export type Column = keyof typeof fields;
export const columns = Object.keys(fields) as Column[];
export const headers: Record<Column, string> = {
  name: "Full name",
  email: "Email",
  resume: "Résumé",
  profile: "LinkedIn PDF",
  github: "GitHub",
  linkedin: "LinkedIn",
};

export function parseSheet(text: string) {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    skipEmptyLines: "greedy",
  });
  const [head, ...rows] = parsed.data;
  if (
    parsed.errors.length ||
    !head ||
    !rows.length ||
    rows.length > 100 ||
    head.length > 150
  )
    throw Error("Use a CSV with headers and 1–100 candidate rows.");
  const mapping: Partial<Record<Column, number>> = {};
  head.forEach((key, index) => {
    const label = key.toLowerCase().replace(/[_-]/g, " ");
    const field = columns.find((k) => fields[k].test(label));
    if (field && mapping[field] === undefined) mapping[field] = index;
  });
  if (rows.some((row) => row.length !== head.length))
    throw Error(
      "Some rows have a different number of columns. Check the CSV and try again.",
    );
  return { head, rows, mapping };
}

export type Sheet = ReturnType<typeof parseSheet>;

export function peopleFrom(sheet: Sheet) {
  return sheet.rows.map((row) => {
    const person = blankPerson();
    for (const key of columns) {
      const index = sheet.mapping[key];
      let value = index === undefined ? "" : (row[index]?.trim() ?? "");
      if (key === "resume" || key === "profile") {
        // Microsoft Forms file uploads may be exported as a JSON array.
        if (value.startsWith("[")) {
          try {
            const url = JSON.parse(value)[0]?.link;
            if (typeof url === "string") value = url;
          } catch {}
        }
      }
      if (key === "github" || key === "linkedin")
        value = value.replace(/^https?:\/\/(?:www\.)?/i, "https://");
      person[key] = value;
    }
    return person;
  });
}

export function matchFiles(list: Person[], files: File[]) {
  const next = list.map((person) => ({ ...person }));
  const key = (s: string) => s.trim().toLowerCase();
  for (const file of files) {
    const matches = next.flatMap((person) =>
      (["resume", "profile"] as const)
        .filter((k) => {
          const doc = person[k];
          return typeof doc === "string" && key(doc) === key(file.name);
        })
        .map((k) => ({ person, k })),
    );
    if (matches.length === 1) matches[0].person[matches[0].k] = file;
    else {
      const stem = file.name.replace(/\.pdf$/i, "");
      const byEmail = next.filter(
        (p) => key(p.email) === key(stem) && !p.resume,
      );
      if (byEmail.length === 1) byEmail[0].resume = file;
      else
        next.push({
          ...blankPerson(),
          name: stem.includes("@") ? "" : stem.replace(/[_-]/g, " "),
          email: stem.includes("@") ? stem : "",
          resume: file,
        });
    }
  }
  return next;
}

export function invalidDocument(value: File | string) {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      return (
        url.protocol !== "https:" ||
        !/^(?:drive\.google\.com|docs\.google\.com|1drv\.ms|onedrive\.live\.com|[a-z0-9.-]+\.sharepoint\.com)$/.test(
          url.hostname,
        )
      );
    } catch {
      return true;
    }
  }
  return !/\.pdf$/i.test(value.name) || value.size > 4194304 || !value.size;
}

export function problem(person: Person, list: Person[]) {
  if (!person.name.trim()) return "Enter a full name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email.trim()))
    return "Enter a valid email address.";
  if (
    list.some(
      (p) =>
        p !== person &&
        p.email.trim().toLowerCase() === person.email.trim().toLowerCase(),
    )
  )
    return "This email appears more than once.";
  if (invalidDocument(person.resume))
    return "Attach a résumé PDF up to 4 MB or use a shared Drive or OneDrive link.";
  if (person.profile && invalidDocument(person.profile))
    return "Check the LinkedIn PDF or attach a file up to 4 MB.";
  if (
    person.github &&
    !/^https:\/\/github\.com\/[a-zA-Z0-9-]{1,39}\/?$/.test(person.github)
  )
    return "Use the GitHub profile URL.";
  if (
    person.linkedin &&
    !/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]{1,150}\/?(?:\?[^#\s]*)?$/.test(
      person.linkedin,
    )
  )
    return "Use the LinkedIn profile URL.";
  return "";
}
