import Link from "next/link";
import { comesFrom, type Guide as GuideData, type StatusInfo } from "../../_lib/guides";

/** Dead ends: called off, lost, replaced or reversed. */
const DEAD_ENDS = /^(cancelled|lost|rejected|superseded|voided|inactive|closed)$/;

/** How a status chip looks: where records start, the good ending, a dead end, or a step on the way. */
function kind(s: StatusInfo, first: string | undefined) {
  if (s.key === first) return "start";
  if (s.main && !s.next.length) return "done";
  if (!s.main && DEAD_ENDS.test(s.key)) return "stop";
  return "";
}

/** A status name that jumps to its explanation. */
function Chip({ s, first }: { s: StatusInfo; first?: string }) {
  return (
    <a href={`#status-${s.key}`} className={`chip ${kind(s, first)}`}>
      {s.label}
    </a>
  );
}

function Fits({ guide, titles }: { guide: GuideData; titles: Record<string, string> }) {
  const side = (links: GuideData["before"], label: string, empty: string) => (
    <div className="fit-col">
      <h3>{label}</h3>
      {links.length ? (
        <ul className="plain">
          {links.map((l) => (
            <li key={l.module}>
              <Link href={`/modules/${l.module}`}>{titles[l.module] ?? l.module}</Link>
              <span>{l.why}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{empty}</p>
      )}
    </div>
  );
  return (
    <div className="fits">
      {side(guide.before, "Comes before", "Nothing: this is where things start.")}
      <div className="fit-this" aria-hidden="true">
        <span>→</span>
        <strong>{titles[guide.module]}</strong>
        <span>→</span>
      </div>
      {side(guide.after, "Comes after", "Nothing: this is the end of the line.")}
    </div>
  );
}

function Statuses({ guide }: { guide: GuideData }) {
  const list = guide.statuses!;
  const byKey = new Map(list.map((s) => [s.key, s]));
  const first = list[0]?.key;
  const main = list.filter((s) => s.main);
  const others = list.filter((s) => !s.main);
  return (
    <>
      <div className="glance">
        <p className="glance-label">The usual path</p>
        <ol className="path">
          {main.map((s) => (
            <li key={s.key}>
              <Chip s={s} first={first} />
            </li>
          ))}
        </ol>
        {others.length > 0 && (
          <p className="glance-other">
            <span className="glance-label">It can also be</span>{" "}
            {others.map((s) => (
              <Chip key={s.key} s={s} first={first} />
            ))}
          </p>
        )}
        <p className="glance-key">
          <span>
            <span className="chip start">Blue</span> where it starts
          </span>
          <span>
            <span className="chip done">Green</span> the good ending
          </span>
          <span>
            <span className="chip stop">Dashed</span> a dead end (called off, lost or replaced)
          </span>
        </p>
      </div>

      <ol className="status-list">
        {list.map((s) => {
          const from = comesFrom(list, s.key);
          return (
            <li key={s.key} id={`status-${s.key}`} className="status-card">
              <div className="status-name">
                <span className={`chip ${kind(s, first)}`}>{s.label}</span>
                {s.key === first && <span className="muted">where {guide.record ?? "a record"} starts</span>}
              </div>
              <p className="status-meaning">{s.meaning}</p>
              <dl className="status-moves">
                <div>
                  <dt>Comes from</dt>
                  <dd>
                    {from.length ? (
                      from.map((f) => <Chip key={f.key} s={f} first={first} />)
                    ) : (
                      <span className="muted">{s.key === first ? `A new ${(guide.record ?? "record").replace(/^an? /, "")} starts here.` : "—"}</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Next step</dt>
                  <dd>
                    {s.next.length ? (
                      <ul className="plain">
                        {s.next.map((m) => (
                          <li key={m.to}>
                            <span className="arrow" aria-hidden="true">→</span>
                            <Chip s={byKey.get(m.to)!} first={first} /> <span>{m.how}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="muted">None. This is final.</span>
                    )}
                  </dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** The plain-language part of a module page. */
export function Guide({ guide, titles }: { guide: GuideData; titles: Record<string, string> }) {
  return (
    <div className="guide">
      <section className="guide-section" id="how" aria-labelledby="how-title">
        <h2 id="how-title">In plain words</h2>
        <p className="plain-words">{guide.plain}</p>
        <p className="who">
          <strong>Who uses it:</strong> {guide.who}
        </p>
      </section>

      <section className="guide-section" id="fits" aria-labelledby="fits-title">
        <h2 id="fits-title">Where it fits</h2>
        <Fits guide={guide} titles={titles} />
      </section>

      {guide.statuses && (
        <section className="guide-section" id="statuses" aria-labelledby="statuses-title">
          <h2 id="statuses-title">Statuses, step by step</h2>
          <p className="section-intro">
            Each {(guide.record ?? "record").replace(/^an? /, "")} is always in one status. Click a status to read what it means, where it comes from and what can happen next.
          </p>
          <Statuses guide={guide} />
        </section>
      )}

      <div className="guide-cols">
        <section className="guide-section" id="actions" aria-labelledby="actions-title">
          <h2 id="actions-title">What you can do here</h2>
          <dl className="defs">
            {guide.actions.map((a) => (
              <div key={a.name}>
                <dt>{a.name}</dt>
                <dd>{a.meaning}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div>
          {guide.rules.length > 0 && (
            <section className="guide-section" id="rules" aria-labelledby="rules-title">
              <h2 id="rules-title">Rules it follows</h2>
              <ul className="rules">
                {guide.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </section>
          )}
          {guide.terms && guide.terms.length > 0 && (
            <section className="guide-section" id="terms" aria-labelledby="terms-title">
              <h2 id="terms-title">Words you'll see</h2>
              <dl className="defs">
                {guide.terms.map((t) => (
                  <div key={t.term}>
                    <dt>{t.term}</dt>
                    <dd>{t.meaning}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
