import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GROUPS, moduleNamed } from "../../_lib/catalog";
import { guideFor } from "../../_lib/guides";
import { SCREENS, screenFor } from "../../_lib/screens";
import { Screens } from "./Screens";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return SCREENS.map((s) => ({ name: s.module }));
}

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const m = moduleNamed((await params).name);
  return m ? { title: `Use ${m.title}`, description: m.summary } : {};
}

export default async function UsePage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const m = moduleNamed(name);
  const spec = screenFor(name);
  if (!m || !spec) notFound();
  const group = GROUPS.find((g) => g.key === m.group)!;
  const guide = guideFor(name);
  return (
    <>
      <header className="module-head use-head">
        <Link className="back" href="/use">
          All screens
        </Link>
        <h1>{m.title}</h1>
        <p className="lede">{guide?.plain ?? m.summary}</p>
        <p className="muted">
          {group.name}. <Link href={`/modules/${name}`}>How it works, statuses and the API</Link>
        </p>
      </header>
      <Screens module={name} title={m.title} />
    </>
  );
}
