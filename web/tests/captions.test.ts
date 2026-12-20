import assert from "node:assert/strict";
import test from "node:test";
import { mergeTurns, readCaption } from "../app/invite/captions";

const answer = {
  id: "t1",
  start: 900,
  speaker: "candidate" as const,
  content: "मैंने जाँच की।",
  complete: true,
  end: 1300,
};
test("a saved turn replaces the live copy without discarding following speech", () => {
  const second = { ...answer, id: "t2", start: 1600 };
  assert.deepEqual(
    mergeTurns([answer], [{ ...answer, content: "draft" }, second]),
    [answer, second],
  );
});
test("live captions accept only known speakers and complete turn shapes", () => {
  const read = (value: unknown) =>
    readCaption(new TextEncoder().encode(JSON.stringify(value)));
  assert.deepEqual(read({ turn: answer }), { turn: answer });
  assert.equal(read({ turn: { id: 1 } }), null);
  assert.equal(read({ content: "hi", speaker: "unknown" }), null);
  assert.equal(readCaption(new Uint8Array([255])), null);
});
