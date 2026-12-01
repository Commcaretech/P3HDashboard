import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import DashboardApp from "@/components/app";
import {Suspense} from "react";
// Inter is self-hosted by next/font at build time (no runtime CDN). The
// variable feeds the font stack in globals.css, which falls back to the
// system stack if the font ever fails to load.
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});
export const metadata: Metadata = {
  title: "P3H | Case Management",
  description: "Internal P3H management",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.variable}><Suspense fallback={<div className="session-check" role="status">Checking secure session...</div>}><DashboardApp>{children}</DashboardApp></Suspense></body>
    </html>
  );
}
