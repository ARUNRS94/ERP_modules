import Link from "next/link";
import { GROUPS, modules } from "./_lib/catalog";
import { Chain } from "./Chain";

export const dynamic = "force-static";

export default function Home() {
  const all = modules();
  return (
    <>
      <section className="hero">
        <h1>The paperwork of a small business, as modules you can reuse.</h1>
        <p className="lede">
          {all.length} modules taken from our apps — enquiries to invoices, purchase orders to stock — that run on any Postgres and plug into each other without sharing tables.
        </p>
        <Chain />
      </section>

      <div className="groups" id="modules">
        {GROUPS.map((g) => (
          <section key={g.key} aria-labelledby={`group-${g.key}`}>
            <div className="group-head">
              <h2 id={`group-${g.key}`}>{g.name}</h2>
              <p>{g.blurb}</p>
            </div>
            <ul className="rows">
              {all
                .filter((m) => m.group === g.key)
                .map((m) => (
                  <li className="row" key={m.name}>
                    <h3>
                      <Link href={`/modules/${m.name}`}>{m.title}</Link>
                    </h3>
                    <p>{m.summary}</p>
                    <span className="docno">{m.doc ?? ""}</span>
                    <span className="counts">
                      {m.tables.length} {m.tables.length === 1 ? "table" : "tables"}
                      <br />
                      {m.live ? (
                        <>
                          <Link href={`/use/${m.name}`}>Use it</Link> · <Link href={`/modules/${m.name}#bench-title`}>Test it</Link>
                        </>
                      ) : (
                        "Own app and UI"
                      )}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
