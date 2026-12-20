import type { Metadata } from "next";
import { Suspense } from "react";
import { modules } from "../_lib/catalog";
import { Console } from "./Console";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "Try the API" };

export default function Playground() {
  const groups = modules()
    .filter((m) => m.live)
    .map((m) => ({ name: m.name, title: m.title, routes: m.routes }));
  return (
    <>
      <header className="play-head">
        <h1>Try the API</h1>
        <p className="lede">
          Every module's routes, on a live database. You act as an admin of a demo company, in a workspace of your own. To get records to work with, make the sample sale and purchase first — or test a module step by step on its own page.
        </p>
      </header>
      <Suspense>
        <Console groups={groups} />
      </Suspense>
    </>
  );
}
