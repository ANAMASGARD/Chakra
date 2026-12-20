import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseMonitor,
  displayActive,
  hasScreenContent,
} from "../app/invite/screen";
import { Devices } from "../app/invite/session";

function picker(surface?: string) {
  const track = {
    enabled: true,
    muted: false,
    readyState: "live",
    getSettings() {
      return { displaySurface: surface };
    },
    stop() {
      this.readyState = "ended";
    },
  };
  const media = {
    async getDisplayMedia(options: DisplayMediaStreamOptions) {
      assert.deepEqual(options.video, { displaySurface: "monitor" });
      assert.equal(options.audio, false);
      return {
        getVideoTracks: () => [track],
        getTracks: () => [track],
      };
    },
  } as unknown as MediaDevices;
  return { media, track };
}

test("the picker releases rejected captures and distinguishes a cancelled prompt", async () => {
  for (const surface of ["browser", "window", undefined]) {
    const { media, track } = picker(surface);
    await assert.rejects(chooseMonitor(media), /Entire Screen|can’t confirm/);
    assert.equal(track.readyState, "ended");
  }
  const { media } = picker();
  media.getDisplayMedia = async () => {
    throw new DOMException("Cancelled", "NotAllowedError");
  };
  await assert.rejects(chooseMonitor(media), /try again/);
});

test("a device retry preserves the display until the interview releases it", async () => {
  const { media, track } = picker("monitor");
  const devices = new Devices();
  devices.display = await chooseMonitor(media);
  devices.closeInputs();
  assert.ok(displayActive(devices.display));
  track.muted = true;
  assert.equal(displayActive(devices.display), false);
  track.muted = false;
  assert.ok(displayActive(devices.display));
  devices.close();
  assert.equal(track.readyState, "ended");
  assert.equal(devices.display, undefined);
});

test("a black capture with a cursor is distinct from a dim interview page", () => {
  const pixels = new Uint8ClampedArray(48 * 27 * 4);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  assert.equal(hasScreenContent(pixels), false);
  pixels.fill(255, 0, 4 * 4);
  assert.equal(hasScreenContent(pixels), false);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([17, 25, 51], i);
  assert.equal(hasScreenContent(pixels), true);
});
