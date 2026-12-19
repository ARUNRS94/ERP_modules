import { useLayoutEffect, type RefObject } from "react";

/**
 * Text, borders and muted tones are derived in CSS from the host's own text
 * colour. What CSS can't inherit (the page background, brand colour, corner
 * radius) is read from the host here. Names cover shadcn/ui, Tailwind 4,
 * Bootstrap and MUI.
 */
const HOST_VARIABLES = {
  "--cf-accent": ["--primary", "--color-primary", "--bs-primary", "--mui-palette-primary-main", "--accent-color"],
  "--cf-on-accent": ["--primary-foreground", "--color-primary-foreground", "--mui-palette-primary-contrastText"],
};
const HOST_RADIUS = ["--radius", "--bs-border-radius", "--mui-shape-borderRadius"];

function asColor(value: string) {
  if (!value) return null;
  if (CSS.supports("color", value)) return value;
  // Older shadcn/ui themes store bare channels: "222 47% 11%".
  return CSS.supports("color", `hsl(${value})`) ? `hsl(${value})` : null;
}

function backgroundBehind(element: HTMLElement) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { backgroundColor } = getComputedStyle(node);
    const alpha = /^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(backgroundColor);
    if (backgroundColor !== "transparent" && Number(alpha?.[1] ?? alpha?.[2] ?? 1) > 0.95) return backgroundColor;
  }
  return "Canvas";
}

export function useHostTheme(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const adopt = () => {
      const host = getComputedStyle(root.parentElement ?? document.documentElement);
      const read = (name: string) => host.getPropertyValue(name).trim();
      const set = (name: string, value: string | null | undefined) =>
        value ? root.style.setProperty(`${name}-host`, value) : root.style.removeProperty(`${name}-host`);
      for (const [name, candidates] of Object.entries(HOST_VARIABLES)) {
        set(name, candidates.map((c) => asColor(read(c))).find(Boolean));
      }
      set("--cf-radius", HOST_RADIUS.map(read).find((v) => v && CSS.supports("border-radius", v)));
      set("--cf-surface", backgroundBehind(root));
    };
    adopt();
    // Follow the host's light/dark switch, however it is implemented.
    const observer = new MutationObserver(adopt);
    for (const node of [document.documentElement, document.body]) {
      observer.observe(node, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-bs-theme", "data-mode"] });
    }
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", adopt);
    return () => {
      observer.disconnect();
      scheme.removeEventListener("change", adopt);
    };
  }, [ref]);
}
