# @erp/ui

The screens' building blocks: React components, CSS effects, transitions and small illustrations, all in one stylesheet with no other dependencies. Browse every piece live, with its code, at `/ui` on the demo site.

```ts
import "@erp/ui/ui.css";
import { Button, DataTable, Drawer, Pill, Steps, Toaster, useToast } from "@erp/ui";
import { PIECES, KINDS } from "@erp/ui/gallery"; // the catalogue the /ui page is built from
```

In Next.js add `@erp/ui` to `transpilePackages` (the demo site does this for every folder under `modules/`). Components are client components.

## What's inside

| Kind | Pieces |
| --- | --- |
| Components | `Button` (primary, secondary, danger, ghost; `busy`), `Pill` with `toneFor(status)`, `Steps`, `Card`, `Field`, `Tabs`, `DataTable` (click a row, highlight new rows), `Modal`, `Drawer`, `Toaster` + `useToast`, `Skeleton`, `Progress`, `EmptyState`, `Stamp`, `Tick`, `Pulse`, `CountUp`, `Tooltip`, `Accordion`, `Timeline`, `Switch`, `inr()` |
| Looks | `<Look name="…">` with `LOOKS`: `neu` (neumorphism), `soft` (soft UI), `glass` (glassmorphism), `clay` (claymorphism), `brutal` (neo-brutalism), `aurora`, `skeuo` (skeuomorphism), `neon` (dark neon). Every kit component inside takes the look on. |
| Micro-interactions | Buttons: press depth (`ui-press`), `ripple` (or `<Button ripple>`), `SuccessButton`, `HoldButton`, `ProgressButton`, `Magnetic`, `confetti()`, toggle squash in `Switch`. Forms: `FloatField`, `StrengthMeter` + `passwordScore`, `PasswordInput` (blinking eye), `OtpInput`, `CharCount`, `ExpandingSearch`, `Segmented` (caterpillar pill), `TiltSlider`, `LikeButton`. Lists: `Handoff`, `SwipeRow`, `ReorderList`, `PullToRefresh`, `TiltCard`, `RubberBand`, `OriginMenu`. Navigation: `morph()` (shared element), `BottomNav`, `RollingNumber`, `UndoToast`. Most run 150–400 ms on spring or ease-out curves, move transform and opacity, and stop under reduced motion; timers that show time left keep running. |
| Effects | Button press, row highlighter flash, field shake on error, skeleton shimmer, pulse dot, stamp, drawn tick |
| Transitions | Tabs that slide the way you moved, modal rise, drawer slide-in, toast, accordion that grows, staggered lists (`ui-stagger`), `ui-enter`, `ui-enter--left`, `ui-enter--right` |
| Illustrations | `Illustration` / `EmptyState` art: inbox, box, receipt, people, calendar, search, ledger, shield (inline SVG, no image files) |

A look re-sets the colour tokens and reshapes cards, buttons, inputs, switches and pills; anything else built on the tokens follows. Looks can wrap one panel or a whole app; don't put one look inside another.

```tsx
<Look name="glass">
  <Card>…</Card>
  <Switch checked={on} onChange={setOn} label="Email the invoice" />
  <Button>Send invoice</Button>
</Look>
```

Colours and spacing are CSS variables (`--ui-carbon`, `--ui-paper`, …) at the top of `ui.css`, so an app can restyle them. Every animation stops for people who set "reduce motion" in their system.

## Adding a piece

1. Add the component to `src/index.tsx` and its classes to `src/ui.css`.
2. Add an entry to `PIECES` in `src/gallery.ts`: `key`, `name`, `kind`, `what` (plain words), `when` to use it, `code`, and the `uses` (exports) and `classes` it needs.
3. Add its live demo to `app/ui/Gallery.tsx`.
4. `npx vitest run modules/ui` checks that every `uses` export and `classes` class exists.
