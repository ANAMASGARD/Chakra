import { readFile } from "node:fs/promises";
import { ImageResponse } from "next/og";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

// The supplied white artwork needs contrast on light browser tabs.
export default async function Icon() {
  const mark = await readFile("public/landing/favicon.png", "base64");
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        background: "#171939",
        borderRadius: 14,
        padding: 4,
      }}
    >
      {/* biome-ignore lint/performance/noImgElement: ImageResponse renders embedded PNGs directly. */}
      <img
        alt=""
        width={56}
        height={56}
        src={`data:image/png;base64,${mark}`}
      />
    </div>,
    size,
  );
}
