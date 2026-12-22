import type { Metadata } from "next";
import { MotionLab } from "./Lab";
import "./inertia.css";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Motion reference",
  description: "Every motion in the Inertia UI reference, running: page transitions, the staggered fade-up, elements, layers, drag and drop, and all the keyframes, with slow motion and a reduced-motion preview.",
};

export default function MotionPage() {
  return <MotionLab />;
}
