// The browser controls the picker. Hints cannot enforce what the user selects.
export async function chooseMonitor(media = navigator.mediaDevices) {
  if (!media?.getDisplayMedia)
    throw Error(
      "Screen sharing needs a supported desktop browser on HTTPS or localhost.",
    );

  const options = {
    video: { displaySurface: "monitor" },
    audio: false, // The two voices are captured separately through LiveKit.
    monitorTypeSurfaces: "include",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
  };
  const stream = await media.getDisplayMedia(options).catch((error) => {
    if (error.name === "NotAllowedError" || error.name === "AbortError")
      throw Error(
        "Screen sharing wasn’t allowed. Choose Entire Screen and click Share to try again.",
      );
    throw Error(
      "Your browser couldn’t capture the display. Check screen sharing permissions and try again.",
    );
  });
  const track = stream.getVideoTracks()[0];
  const surface = track?.getSettings().displaySurface;
  if (track?.readyState === "live" && surface === "monitor") return track;
  for (const item of stream.getTracks()) item.stop();
  if (surface === "window" || surface === "browser")
    throw Error(
      `You shared a ${surface === "window" ? "window" : "tab"}. Select Entire Screen and click the display tile.`,
    );
  if (!surface)
    throw Error(
      "This browser can’t confirm a full display. Try a current desktop version of Chrome or Brave.",
    );
  throw Error("Screen sharing stopped. Choose your display again.");
}

export function displayActive(track?: MediaStreamTrack) {
  return (
    track?.readyState === "live" &&
    track.enabled &&
    !track.muted &&
    track.getSettings().displaySurface === "monitor"
  );
}

// Ignore a bright cursor on an otherwise black capture. Dark themes still pass.
export function hasScreenContent(rgba: Uint8ClampedArray) {
  let lit = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) > 12) lit++;
  }
  return lit > (rgba.length / 4) * 0.01;
}
