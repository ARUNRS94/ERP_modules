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
          Each module has a scenario of real API calls: the normal flow and the rules that should refuse a request. Run them all here, or open a module to go step by step and change what is sent.
        </p>
      </header>
      <AllTests scenarios={SCENARIOS} titles={titles} />
    </>
  );
}
