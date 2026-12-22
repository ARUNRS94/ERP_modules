import type { Metadata } from "next";
import Link from "next/link";
import { KINDS, PIECES } from "@erp/ui/gallery";
import { GITHUB } from "../_lib/catalog";
import { Gallery, Specimen } from "./Gallery";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "UI kit", description: "The components, looks, micro-interactions, effects, transitions and drawings the ERP screens are built from, live, with code to copy." };

export default function UiKit() {
  const count = (k: string) => PIECES.filter((p) => p.kind === k).length;
  return (
    <>
      <section className="kit-hero">
        <div className="kit-hero-text">
          <h1>A screens kit that feels like good paper.</h1>
          <p className="lede">
            @erp/ui is one stylesheet and a few React components. Everything on this page is live: press it, drag it, type in it, then copy its code. Motion only explains a change, stays between 150 and 400 ms, and stops for anyone whose device asks for less.
          </p>
          <ul className="kit-facts" aria-label="What's inside">
            {KINDS.map((k) => (
              <li key={k.key}>
                <a href={`#kit-${k.key}`}>
                  <strong>{count(k.key)}</strong> {k.name.toLowerCase()}
                </a>
              </li>
            ))}
          </ul>
          <p className="kit-install">
            <code>import &quot;@erp/ui/ui.css&quot;</code>
            <a href={`${GITHUB}/tree/main/modules/ui`}>The package on GitHub</a>
            <Link href="/ui/motion">Motion reference</Link>
          </p>
        </div>
        <Specimen />
      </section>
      <Gallery />
    </>
  );
}
