import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "FusionAuth Management",
  description: "Operator workspace for FusionAuth tenants",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
