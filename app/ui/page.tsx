import type { Metadata } from "next";
import { GITHUB } from "../_lib/catalog";
import { Gallery } from "./Gallery";

export const dynamic = "force-static";
export const metadata: Metadata = { title: "UI kit", description: "The components, effects, transitions and drawings the ERP screens are built from, live, with code to copy." };

export default function UiKit() {
  return (
    <>
      <section className="hero">
        <h1>The UI kit the screens are built from.</h1>
        <p className="lede">
          @erp/ui: one stylesheet and a few React components. Every piece below is live: press it, open it, play its motion again, and copy its code. Motion only explains a change, and it stops for anyone whose device asks for less motion.
        </p>
        <p className="muted">
          <a href={`${GITHUB}/tree/main/modules/ui`}>The package on GitHub</a>. Add it with <code>import &quot;@erp/ui/ui.css&quot;</code> once, then import the components.
        </p>
      </section>
      <Gallery />
    </>
  );
}
