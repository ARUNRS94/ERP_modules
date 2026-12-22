import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GITHUB, GROUPS, moduleNamed, modules, readme } from "../../_lib/catalog";
import { guideFor } from "../../_lib/guides";
import { scenarioFor } from "../../_lib/scenarios";
import { Guide } from "./Guide";
import { Bench } from "./Bench";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return modules().map((m) => ({ name: m.name }));
}

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const m = moduleNamed((await params).name);
  return m ? { title: m.title, description: m.summary } : {};
}

export default async function ModulePage({ params }: { params: Promise<{ name: string }> }) {
  const m = moduleNamed((await params).name);
  if (!m) notFound();
  const group = GROUPS.find((g) => g.key === m.group)!;
  const scenario = m.live ? scenarioFor(m.name) : null;
  const titles = Object.fromEntries(modules().map((x) => [x.name, x.title]));
  const guide = guideFor(m.name);
  const toc = [
    guide && ["#how", "How it works"],
    guide?.statuses && ["#statuses", "Statuses"],
    scenario && ["#bench-title", "Test it"],
    ["#developers", "For developers"],
  ].filter(Boolean) as [string, string][];

  return (
    <>
      <header className="module-head">
        <Link className="back" href={`/#group-${m.group}`}>
          {group.name}
        </Link>
        <h1>{m.title}</h1>
        <p className="lede">{m.summary}</p>
        <dl className="facts">
          <div>
            <dt>Package</dt>
            <dd>@erp/{m.name}</dd>
          </div>
          <div>
            <dt>Taken from</dt>
            <dd>{m.from}</dd>
          </div>
          {m.doc && (
            <div>
              <dt>First document number</dt>
              <dd className="docno">{m.doc}</dd>
            </div>
          )}
          <div>
            <dt>Needs</dt>
            <dd>{m.dependsOn.length ? m.dependsOn.map((d) => `@erp/${d}`).join(", ") : "Nothing else"}</dd>
          </div>
        </dl>
      </header>

      {m.live && (
        <p className="use-cta">
          <Link className="ui-btn" href={`/use/${m.name}`}>
            Open the {m.title.toLowerCase()} screens
          </Link>
          <span className="muted">Click through it like an app, with your own practice data.</span>
        </p>
      )}

      <nav className="toc" aria-label="On this page">
        <span className="muted">On this page:</span>
        {toc.map(([href, label]) => (
          <a key={href} href={href}>
            {label}
          </a>
        ))}
      </nav>

      {guide && <Guide guide={guide} titles={titles} />}

      {scenario && <Bench scenario={scenario} routes={m.routes} titles={titles} />}

      <h2 className="dev-title" id="developers">
        For developers
      </h2>
      <div className="module-body">
        <article className="prose" dangerouslySetInnerHTML={{ __html: readme(m.name) }} />

        <aside className="side">
          {m.routes.length > 0 && (
            <section>
              <h2>API routes</h2>
              <ul className="plain">
                {m.routes.map((r) => (
                  <li key={`${r.method} ${r.path}`} className="route">
                    <span className={`method ${r.method}`}>{r.method}</span>
                    <code>{r.path.replace("/api/erp", "")}</code>
                    <Link href={`/playground?method=${r.method}&path=${encodeURIComponent(r.path)}`} aria-label={`Try ${r.method} ${r.path}`}>
                      Try
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!m.live && (
            <section>
              <h2>Running it</h2>
              <p className="hint">
                Cash flow comes with its own API handler and React screens, so it isn't part of this demo. See the{" "}
                <a href={`${GITHUB}/tree/main/modules/cashflow`}>package on GitHub</a>.
              </p>
            </section>
          )}

          <section>
            <h2>Tables</h2>
            {m.tables.map((t) => (
              <details className="table" key={t.name}>
                <summary>
                  {t.name} <span className="muted">({t.columns.length} columns)</span>
                </summary>
                <ul className="cols">
                  {t.columns.map((c) => (
                    <li key={c.name}>
                      <code>{c.name}</code> <span>{c.type}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </section>

          <section>
            <h2>Permissions</h2>
            <ul className="plain">
              {m.permissions.map((p) => (
                <li key={p.key} className="perm">
                  <code>{p.key}</code>
                  <span>{p.label}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
