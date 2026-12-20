import assert from "node:assert/strict";
import test from "node:test";
import {
  matchFiles,
  parseSheet,
  peopleFrom,
  problem,
} from "../app/dashboard/imports";

test("Forms export handles quoted commas, extra columns and distinct LinkedIn fields", () => {
  const rows = peopleFrom(
    parseSheet(
      '\uFEFFTimestamp,Full Name,Email Address,Resume,LinkedIn Profile,LinkedIn PDF,GitHub URL\r\nnow,"Shah, Priya",p@example.org,priya.pdf,https://www.linkedin.com/in/priya,profile.pdf,https://github.com/priya',
    ),
  );
  const pdf = (name: string) => new File(["%PDF-"], name);
  const [p] = matchFiles(rows, [pdf("profile.pdf"), pdf("priya.pdf")]);
  assert.equal(p.name, "Shah, Priya");
  assert.equal(p.linkedin, "https://linkedin.com/in/priya");
  assert.equal((p.profile as File).name, "profile.pdf");
  assert.equal((p.resume as File).name, "priya.pdf");
  assert.equal(problem(p, [p]), "");
});
test("multiple uploads match by name, never CSV order", () => {
  const rows = peopleFrom(
    parseSheet(
      "name,email,resume\nOne,one@example.org,\nTwo,two@example.org,https://drive.google.com/open?id=abc",
    ),
  );
  const linked = matchFiles(rows, [new File(["one"], "one@example.org.pdf")]);
  assert.equal(linked.length, 2);
  assert.equal(problem(linked[0], linked), "");
  assert.equal(problem(linked[1], linked), "");
  assert.match(
    problem(linked[1], [...linked, { ...linked[1], email: "TWO@example.org" }]),
    /more than once/,
  );
});
test("unknown file hosts and malformed columns need correction", () => {
  const [p] = peopleFrom(
    parseSheet(
      "Name,Email,Resume\nOne,one@example.org,https://drive.google.com.example.org/cv",
    ),
  );
  assert.match(problem(p, [p]), /Attach/);
  assert.throws(() => parseSheet("Name,Email\nOne,one@example.org,Second"));
});

test("LinkedIn imports accept profile slugs and reject unsafe path segments", () => {
  const [person] = peopleFrom(
    parseSheet(
      "Name,Email,Resume,LinkedIn\nOne,one@example.org,https://drive.google.com/open?id=abc,https://in.linkedin.com/in/one-123/?trk=x",
    ),
  );
  assert.equal(problem(person, [person]), "");
  for (const slug of ["..", "%2e%2e", "one%2fother", "one/posts"]) {
    const invalid = { ...person, linkedin: `https://linkedin.com/in/${slug}` };
    assert.match(problem(invalid, [invalid]), /LinkedIn/);
  }
});
