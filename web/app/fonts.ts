import { DM_Sans, Marcellus } from "next/font/google";

export const sans = DM_Sans({ subsets: ["latin"] });
export const display = Marcellus({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-display",
});
