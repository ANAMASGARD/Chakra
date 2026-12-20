import assert from "node:assert/strict";
import test from "node:test";
import { FramingCheck } from "../app/invite/framing";

const video = {
  readyState: 4,
  videoWidth: 640,
  videoHeight: 480,
  paused: false,
} as HTMLVideoElement;
const track = {
  readyState: "live",
  muted: false,
  enabled: true,
} as MediaStreamTrack;
const face = { boundingBox: { width: 160 } };

test("an unreadable direct frame retries through a local canvas", () => {
  let copies = 0;
  const check = new FramingCheck(
    {
      detectForVideo(source) {
        if (source === video) throw Error("WebGL video upload failed");
        return { detections: [face] };
      },
      close() {},
    },
    () => ({
      canvas: {} as HTMLCanvasElement,
      drawImage() {
        copies++;
      },
    }),
  );
  assert.equal(check.inspect(video, track), "ready");
  assert.equal(check.inspect(video, track), "ready");
  assert.equal(copies, 2);
});

test("a failed detector requires confirmation and a live camera, including after setup", () => {
  const check = new FramingCheck(
    {
      detectForVideo() {
        throw Error("Detector failed");
      },
      close() {},
    },
    () => null,
  );
  assert.equal(check.inspect(video, track), "manual");
  assert.equal(check.accepted(video, track), false);
  check.confirm();
  assert.equal(check.accepted(video, track), true);
  assert.equal(check.accepted(video, { ...track, readyState: "ended" }), false);
  assert.equal(check.accepted(video, { ...track, muted: true }), false);
  assert.equal(check.accepted({ ...video, readyState: 1 }, track), false);
  assert.equal(check.accepted(video, undefined), false);
  assert.equal(new FramingCheck().accepted(video, track), false);
});

test("no face, multiple faces and tiny detections still require reframing", () => {
  for (const detections of [
    [],
    [face, face],
    [{ boundingBox: { width: 4 } }],
  ]) {
    const check = new FramingCheck({
      detectForVideo: () => ({ detections }),
      close() {},
    });
    check.confirm();
    assert.equal(check.inspect(video, track), "position");
    assert.equal(check.accepted(video, track), false);
  }
});
