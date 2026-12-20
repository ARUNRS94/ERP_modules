import type { Metadata } from "next";
import { modules } from "../_lib/catalog";
import { SCENARIOS } from "../_lib/scenarios";
import { AllTests } from "./AllTests";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "Test the modules" };

export default function TestPage() {
  const titles = Object.fromEntries(modules().map((m) => [m.name, m.title]));
  return (
    <>
      <header className="play-head">
        <h1>Test the modules</h1>
        <p className="lede">
          Each module has a short test: the steps a person would take in the app, plus a few things the module should refuse (like overpaying an invoice). Run them all here and check every bar turns green, or open a module to go step by step.
        </p>
      </header>
      <AllTests scenarios={SCENARIOS} titles={titles} />
    </>
  );
}
