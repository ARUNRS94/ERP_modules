import type { Metadata } from "next";
import { Archivo } from "next/font/google";
import Link from "next/link";
import { GITHUB } from "./_lib/catalog";
import "@erp/ui/ui.css";
import "./globals.css";

// One family; its width axis does the work: expanded for document numbers, normal for reading.
const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

export const metadata: Metadata = {
  title: { default: "ERP modules", template: "%s – ERP modules" },
  description: "Reusable ERP modules for small businesses: enquiries to invoices, purchase orders to stock, on any Postgres.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <header className="top">
          <Link href="/" className="wordmark">
            ERP modules
          </Link>
          <nav aria-label="Main">
            <Link href="/#modules">Modules</Link>
            <Link href="/use">Use the modules</Link>
            <Link href="/test">Test the modules</Link>
            <Link href="/ui">UI kit</Link>
            <Link href="/playground">Try the API</Link>
            <a href={GITHUB}>Source on GitHub</a>
          </nav>
        </header>
        <main id="main">{children}</main>
        <footer className="foot">
          <p>Built from magu, t3test, Freshmakers, purplerings, project_cost_tracker and cashflow. The live demo keeps its data in an in-memory Postgres inside each server instance: it resets when the instance restarts, and under load a second instance starts with its own copy. Each browser tests in its own workspace, so testers don't see each other's data.</p>
        </footer>
      </body>
    </html>
  );
}
