import type { Metadata } from "next";
import Link from "next/link";
import { GROUPS, modules } from "../_lib/catalog";
import { screenFor } from "../_lib/screens";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "Use the modules", description: "Point-and-click screens for every module: add records, move them along, read the reports." };

export default function UseIndex() {
  const all = modules().filter((m) => screenFor(m.name));
  return (
    <>
      <section className="hero">
        <h1>Use the modules like an app.</h1>
        <p className="lede">Every module has screens: lists you can click into, forms to add things, buttons for what can happen next, and reports. No API calls to read. Your data stays in this browser&apos;s own practice workspace.</p>
      </section>
      <div className="groups">
        {GROUPS.map((g) => {
          const list = all.filter((m) => m.group === g.key);
          if (!list.length) return null;
          return (
            <section key={g.key} aria-labelledby={`use-${g.key}`}>
              <div className="group-head">
                <h2 id={`use-${g.key}`}>{g.name}</h2>
                <p>{g.blurb}</p>
              </div>
              <ul className="use-grid">
                {list.map((m) => (
                  <li key={m.name}>
                    <Link href={`/use/${m.name}`} className="use-tile">
                      <strong>{m.title}</strong>
                      <span>{screenFor(m.name)!.views.map((v) => v.title).join(" · ")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
