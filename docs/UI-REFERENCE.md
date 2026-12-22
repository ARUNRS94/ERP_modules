# Inertia UI reference

What the interface looks like, how each element moves, and where to change it.
Describes the app as of commit `97b0d73` (22 December 2026). Sizes and timings were read from the running app at 1366 px and 390 px wide.

**If this file and the code disagree, the code is right.** Update this file when you change a value.

- [1. Design type](#1-design-type)
- [2. Design tokens](#2-design-tokens)
- [3. Motion rules and tokens](#3-motion-rules-and-tokens)
- [4. Page transitions and the staggered fade-up](#4-page-transitions-and-the-staggered-fade-up)
- [5. Element reference](#5-element-reference)
- [6. Page by page](#6-page-by-page)
- [7. Phones, tablets and touch](#7-phones-tablets-and-touch)
- [8. Reduced motion](#8-reduced-motion)
- [9. Keyframes](#9-keyframes)
- [10. How to add or change something](#10-how-to-add-or-change-something)

---

## 1. Design type

**Monochrome, card based, "ink on paper".**

- Off-white page, white cards, near-black text and main buttons, and a black floating side rail.
- Colour carries meaning only: status, priority, warnings, and each project's own colour.
- Large rounded corners, thin borders, very light shadows. Shadows grow on hover.
- Selected things are **black pills**: tabs, switches, today's date.
- Tight bold headings; small uppercase, widely spaced section titles.
- Light theme only. `src/theme.ts` pins it even when the device prefers dark.
- Simple line icons from one set: `src/components/Icons.tsx`.

**Built with:** React 19, one plain CSS file (`src/index.css`), and Framer Motion 15. There is no CSS framework or component library.

## 2. Design tokens

All tokens are CSS variables in `:root` blocks in `src/index.css`. Some are set twice; the later one wins, and those are the values below.

### Colours

| Token | Value | Used for |
|---|---|---|
| `--bg` | `#f4f4f2` | Page background |
| `--surface` | `#ffffff` | Cards, inputs, menus, dialogs |
| `--surface-2` | `#fafaf9` | Row hover, table heads, weekend days |
| `--surface-3` | `#efefed` | Board columns, tab bars, tracks |
| `--border` / `--border-strong` | `#e6e6e3` / `#d4d4d0` | Lines / buttons and search boxes |
| `--card-border` / `--card-border-hover` | `#eaeaea` / `#dddddd` | Cards |
| `--hairline` | 8% of the text colour | Faint dividers |
| `--text` / `--text-2` / `--muted` | `#0a0a0a` / `#2e2e2e` / `#74746f` | Main, secondary and quiet text |
| `--primary` / `--on-primary` | `#0a0a0a` / `#ffffff` | Main buttons and pills / text on them |
| `--success` / `--success-soft` | `#15803d` / `#e6f4ea` | Done, on track |
| `--warn` / `--warn-soft` | `#b45309` / `#fbf0e0` | At risk, blocked |
| `--danger` / `--danger-soft` | `#c62828` / `#fbe9e9` | Overdue, off track, delete |

**Side rail:** background `#080808`, text `#9c9c9c`, quiet text `#5e5e5e`, hover `#202020`, active `#252525`.

**Priorities** (defaults; each workspace can change them in Settings, which sets `--prio-*`):

| Low | Medium | High | Urgent |
|---|---|---|---|
| `#6b7280` | `#4f6bed` | `#e8832a` | `#e0524d` |

**Task status dots:** To do = grey ring, In progress = black, Blocked = amber, In review = grey, Done = green.

**Project status pills:** On track = green, At risk = amber, Off track = red, On hold = grey, Complete = black on light grey.

### Type

Font stack: `'Inter'`, then the device's own interface font. **The app does not load Inter itself**, so most people see Segoe UI (Windows), San Francisco (Apple) or Roboto (Android).

| Text | Size / weight | Letter spacing |
|---|---|---|
| Page title (`h1`) | 21–28 px / 680 | −0.035em |
| Calendar month title | 20 px / 680 | −0.03em |
| Dialog title (`h2`) | 18 px / 650 | −0.02em |
| Card title (`.panel-card h3`) | 14 px / 650 | −0.01em |
| Dashboard number | 28 px / 680 | −0.04em |
| Body | 14 px / 400 | −0.003em |
| Task title | 14 px / 500 | normal |
| Section title | 11.5 px / 650, uppercase | 0.12em |
| Pills | 12 px / 600 | 0.01em |

Numbers use equal-width digits, so they do not wobble while counting.

### Shape, shadow and spacing

| Item | Value |
|---|---|
| Small / standard / large radius | 8 / 12 / 18 px (`--radius-sm`, `--radius`, `--radius-lg`) |
| Card radius | 14 px (`--card-radius`) |
| Buttons and inputs | 10 px |
| Pills, tabs, switches | 999 px |
| Card shadow, resting / hover | `0 1px 2px` at 4% / `0 5px 16px` at 6% |
| Menus, dialogs | `--shadow-lg`: `0 30px 70px -12px` at 30% |
| Page padding | 18–30 px top, 14–36 px sides, 80 px bottom |
| Page width | Up to 1240 px; Timeline and Calendar are wider |
| Top bar height | 60 px |
| Side rail | 80 px closed, 248 px open, 10 px gap around it, 18 px radius |

## 3. Motion rules and tokens

1. Motion must be slow enough to see. Arrivals and travel take about 450–650 ms; hover and press 200–360 ms.
2. Use ease-out or spring curves. Only the endless loading spinners are linear.
3. Move things with `transform` and `opacity`. Exceptions: blur on desktop, the tab pill, and the side rail's width.
4. Closing is faster than opening.
5. Always respect the device's "reduce motion" setting.

### Durations

CSS and JavaScript share these; `motionMs()` in `src/motion.ts` reads them.

| Token | Time | Used for |
|---|---|---|
| `--dur-fast` | 200 ms | Presses, ticks, drop lines |
| `--dur-hover` | 240 ms | Button and item hovers |
| `--dur-exit` | 260 ms | Anything closing, old page leaving |
| `--dur-label` | 300 ms | Side rail labels |
| `--dur-popover` | 320 ms | Backdrops, small popups |
| `--dur-card` | 360 ms | Card hovers, task changes, small arrows |
| `--dur-sidebar-out` / `-in` | 420 / 480 ms | Side rail closing / opening |
| `--dur-modal` | 460 ms | Dialogs |
| `--dur-drawer` | 540 ms | Task panel, gliding tasks, calendar page turn |
| `--dur-page` | 620 ms | Blocks revealed while scrolling |
| `--dur-glide` | 620 ms | Tab pill |
| `--dur-liquid` | 640 ms | Task circle filling |
| `--dur-progress` | 1000 ms | Progress bars and charts |
| `--dur-hold` | 1100 ms | Hold to delete (a safety delay, not decoration) |
| `--dur-number` | 1200 ms | Numbers counting up |

### Curves

| Token | Value | Feel |
|---|---|---|
| `--ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Buttons, hovers, icons |
| `--ease-enter` | `cubic-bezier(0.22, 1, 0.36, 1)` | Things arriving; long soft landing |
| `--ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | Things leaving |
| `--ease-spring` | `cubic-bezier(0.3, 1.5, 0.5, 1)` | Small overshoot: ticks, badges, switches |

### Which file does what

| File | Job |
|---|---|
| `src/index.css` | Tokens, element styles, CSS animations |
| `src/entrance.ts` | Staggered fade-up, single arrivals, labels that beat |
| `src/components/Swap.tsx` | Old page out, new page in (`AnimatePresence`) |
| `src/components/Motion.tsx` | Tab pill (`Glide`), `HoldButton`, `ProgressButton` |
| `src/motion.ts` | Gliding tasks, scroll reveal, tooltips, menus growing from the tap, magnetic buttons, vibration |
| `src/touchDrag.ts` | Drag and drop for mouse and touch |
| `src/busy.ts` | Loading line at the top |
| `src/components/Skeleton.tsx` | Loading outlines |
| `src/components/Common.tsx` | Dialogs, `AnimatedNumber` |

## 4. Page transitions and the staggered fade-up

Plays on page changes, project view changes, and after a refresh.

1. **Old page leaves:** fades out and lifts 12 px, 260 ms (`Swap.tsx`). The new page waits for this, except after a refresh.
2. **New page box** fades in, 360 ms, scrolled to the top.
3. **Pieces rise one by one** in reading order, line by line and left to right (`entrance.ts`).

- **Gap between pieces:** 0.06 s, shortened on busy pages so the last piece starts within about 0.75 s.
- **Whole page:** about 1–1.8 s in testing.
- **Limit:** 90 pieces. Anything off screen is skipped.
- **After a refresh:** side rail items also slide in 12 px from the left (0.04 s apart) and top bar items drop 10 px, 0.55 s each.
- **Pressing a piece** that is still arriving puts it in place at once.

| Piece | Starts from | Time |
|---|---|---|
| Breadcrumb, page heading, tabs, toolbars, section titles | 16 px lower, 6 px blur* | 0.55 s |
| Dashboard, project and overview cards | 16 px lower, 98.5% size, 6 px blur* | 0.62 s |
| Board columns and cards, calendar days, "Unscheduled", timeline frame, workspace cards | 16 px lower, 98.5% size | 0.62 s |
| White box behind lists and tables | Fade only | 0.45 s |
| Rows, subtasks, comments, minutes, agenda days, table rows, empty messages, "Add a task" | 16 px lower | 0.55 s |
| Lines inside cards, report bars, activity, notifications | 10 px lower, +0.1 s | 0.5 s |
| Calendar tasks and milestones | 8 px lower, 90% size, spring, +0.15 s | 0.5 s |
| Timeline bars | 20% width, growing from the start date, +0.15 s | 0.7 s |
| Timeline bar names | Fade, +0.45 s | 0.35 s |
| Timeline task names | 12 px from the left, +0.1 s | 0.5 s |

\* Blur only with a mouse or trackpad. It costs too much on phones.

**Something added later** (a new task, a comment) arrives alone, dropping in 8–12 px from above.

**Further down the page:** blocks rise 8 px and fade in when scrolled to, 620 ms, up to 150 ms apart.

**Labels that change** (counts, pills, priorities, dates, avatars) swell to 116% and back, 440 ms. A new dropdown choice rolls in from 8 px below, 360 ms.

## 5. Element reference

"Press" means while the mouse button or finger is down.

### Buttons and controls

| Element | Look | Motion |
|---|---|---|
| Button `.btn` | White, 1 px border, 36 px high, 10 px radius, weight 550 | Hover: up 1 px, 240 ms. Press: 98% size, 200 ms |
| Main button `.btn.primary` | Black with a faint top sheen, white text | As above, plus a stronger shadow. In page headings, empty messages and sign-in it leans up to 4 px towards the mouse |
| Small / ghost / danger | 30 px high / no border / red text | Same as button |
| Icon button `.icon-btn` | 34 px square, no border, grey icon | Hover: grey background, 240 ms. Press: 94% size |
| Saving button (`ProgressButton`) | Slims into a bar | 510 ms to slim; bar loops every 1.1 s; "Done" pops in with a spring and stays 1.5 s |
| Hold to delete (`HoldButton`) | Red fill from the left | Fills over 1100 ms; drains in 510 ms if released; hint pops in, 380 ms |
| Spinner in a button | 16 px ring | One turn every 0.7 s |
| Text input | White, 39 px high, 10 px radius | Focus: black border and 3 px soft ring, 240 ms |
| Dropdown `.select` | Like an input, with an arrow | Arrow turns, 360 ms; see Menu for the list |
| Switch | 38×22 px pill; grey off, black on | Knob springs across, 540 ms, and stretches while pressed |
| Checkbox, radio | Browser control | Press: 90% size. Tick: swells to 115%, 360 ms |
| Task circle `.circle` | 22 px ring; filled when done | Fills with liquid, 640 ms, then the tick springs in, 420 ms |
| Colour swatch | 26 px circle | Chosen one pops in, 380 ms |
| Search box | 10 px radius | On phones the icon stretches into the full field, 540 ms |
| Link | Underline drawn on hover | Left to right, 360 ms |

### Navigation

| Element | Look | Motion |
|---|---|---|
| Tabs `.tabs` | Grey pill bar; active tab is a black pill, white text | The pill stretches over both tabs, then catches up, 620 ms. Text changes in about 370 ms; the icon hops 3 px, 510 ms |
| Segmented switch `.seg` | Same style, smaller | Same as tabs |
| Side rail (wide screens) | Black, floating, icons only when closed | Opens on hover after 160 ms, closes 300 ms after leaving. Width 480 ms open, 420 ms close; labels fade and slide in |
| Side menu (900 px and under) | Slides over from the left | The page shrinks to 92%, rounds its corners and moves aside, 480 ms |
| Side rail link | 40 px high, 10 px radius | Hover: background 240 ms, icon grows to 112% |
| Project tree | Folding list | Height and fade, 480 ms open, 420 ms close; arrow turns |
| Top bar | See-through, blurred, 60 px | Shadow and a thin scroll progress line appear once scrolled |

### Cards and lists

| Element | Look | Motion |
|---|---|---|
| Dashboard card `.stat` | White, 14 px radius, 40 px icon tile | Hover: up 5 px with a larger shadow, 360 ms. The number counts up |
| Project card | White, 3 px stripe in the project's colour, progress bar | Hover: up 5 px, 350 ms; an arrow slides in |
| Overview card `.panel-card` | White, 12 px radius, 18 px padding | Hover: border darkens |
| Board column | Grey, 12 px radius, 250 px wide or more | Outlined while something is dragged over it |
| Board card `.kcard` | White, 10 px radius | Hover: up 2 px, 360 ms |
| Task row `.row` | White list, thin dividers | Hover: background, 240 ms. Deleted: slides 8 px right and fades, 360 ms |
| Subtasks | Under their task | Unfold: rise 8 px, 360 ms; arrow turns |
| Table | Small uppercase heads, 12×16 px cells | Row hover: background, 240 ms |
| Empty message | Dashed white box, 44 px black icon tile | Icon springs in, 510 ms |

### Labels and small marks

| Element | Look | Motion |
|---|---|---|
| Status pill `.pill` | Soft colour, round, 12 px | Beats when it changes |
| Priority label `.prio` | 16% of the priority colour, 6 px radius | Beats when it changes |
| Count | Outlined round number | Beats when it changes |
| Notification badge | Red, 10 px bold | Springs in, 450 ms; the bell rings, 640 ms |
| Avatar | Round, initials or picture | Hover: ring, 240 ms. In a group: up 4 px |
| Status and colour dots | Small circles | Grow to 130% when their row is hovered, spring |
| Progress bar | 7 px high | Grows from the left, 1000 ms after a 260 ms wait |
| Counting number | Equal-width digits | 1200 ms, fast then slow |

### Layers

| Element | Look | Opens | Closes |
|---|---|---|---|
| Menu, dropdown list | White, 12 px radius, large shadow | Grows from 72% at the point pressed, 420 ms; items follow | At once |
| Dialog | White, 18 px radius, up to 640 px wide, page blurred behind | Grows from 88% at the point pressed, 460 ms; fields follow | 260 ms |
| Dialog on phones | Sheet from the bottom, with a handle | Slides up 40 px, 460 ms | Slides down, 260 ms; or pull it down |
| Task panel | 470 px, right side | Slides in, 540 ms; sections follow | 260 ms |
| Tooltip | Black, 12 px text | After 320 ms, fades and moves 4 px, 240 ms. Mouse only | 240 ms |
| Message (toast) | Black, bottom middle | Springs up 12 px, 420 ms | After 6 s or on click, 260 ms |

Items inside menus, dialogs and the task panel rise 8 px one after another: 420 ms each, starting 50–210 ms in.

### Icon hover details (mouse only, 360 ms)

| Icon | Movement |
|---|---|
| Plus, close | Quarter turn |
| Settings | 45° turn |
| Repeat | Half turn |
| Left, right, download | 2 px in their direction |
| Edit, trash, copy, eye, zap | Grow to 114% |
| Bell | Tilts 12° |

### Loading

| Element | When | Motion |
|---|---|---|
| Splash | App starting | Logo turns, 2.4 s a loop |
| Page outline | Workspace loading | Grey shapes of the page being opened, with a sweep of light every 1.4 s |
| Loading line | A request takes over 220 ms | 3 px black line across the top, 1.1 s a loop. Not shown for background refreshes |

## 6. Page by page

| Page | Layout | Special motion |
|---|---|---|
| **Sign in** | Artwork with a white sheet on the right; on phones the sheet comes from the bottom | Sheet slides in 48 px (72 px up on phones), 640 ms; fields follow; labels float up on focus; a wrong password shakes the form; on success the page parts |
| **Dashboard** | Greeting, number cards, project cards, two lists | Staggered fade-up, numbers count up |
| **Overview** | Grid of cards | Staggered fade-up, bars grow |
| **List** | Grouped by status | Filters, sorting and completing make rows glide to their new place, 540 ms |
| **Board** | Five columns; scrolls sideways when narrow | Same glide; dragged cards tilt |
| **Timeline** | Names on the left, bars on the right | Bars grow from the start date; the today line drops, 540 ms; arrows fade in last; zoom eases and keeps the date under the pointer |
| **Calendar** | Rounded day cards with 8 px gaps, grey "Unscheduled" column. Today has a black outline and black number. Tasks: 13% priority colour with a dot | Months slide in from the side they belong to, 540 ms, while the old one leaves in 260 ms. Day hover: up 3 px |
| **Reports** | Number cards and charts | Bars grow, 1000 ms; hovering one part fades the others to 45% |
| **My tasks, Teams, Members, Meetings, Settings** | Headings with lists, tables or cards | Staggered fade-up |

### Drag and drop

- Mouse: starts at once. Touch: press and hold 280 ms; moving more than 8 px first counts as scrolling.
- A copy follows the pointer and tilts up to 9° with speed (timeline bars move in place instead). The original fades to 35%.
- A black line marks the landing place. On the calendar the whole day highlights; on the timeline a dashed slot and a date label appear.
- On release the copy glides home and its neighbours close the gap, 540 ms.
- Near an edge, the page scrolls by itself.

## 7. Phones, tablets and touch

| Width | Main changes |
|---|---|
| Up to 1100 px | "Unscheduled" moves under the calendar; dashboard lists stack |
| Up to 900 px | Side rail becomes a slide-over menu |
| Up to 760 px | Dialogs become sheets, tables become stacked blocks, filters fold away, calendar shows Agenda instead of Month, board columns fill 82% of the width |

- **Touch screens** have no hover lifts: cards and rows shrink to 98.5% while pressed.
- Touch targets grow: switches are 44×26 px and dropdown items 44 px high.
- The calendar can be swiped sideways and the timeline pinched to zoom.
- Android phones give short vibrations on completing a task, picking something up and hold-to-delete. iPhones do not support this.

## 8. Reduced motion

With "reduce motion" on:

- The staggered fade-up, single arrivals and scroll reveal are off.
- Slides, growth, lifts and counting are removed. Colour changes and simple fades stay.
- Page changes still fade.
- The turning logo and the light sweep stop.

Test it with: Windows Settings → Accessibility → Visual effects → Animation effects; macOS and iOS Settings → Accessibility → Motion.

## 9. Keyframes

All in `src/index.css`. Several are defined more than once: the last one wins, and the reduced-motion versions are plain fades.

| Name | Movement | Used by |
|---|---|---|
| `fade` / `fade-out` | Opacity | Backdrops, small swaps |
| `rise` | Up 8 px and fade | Items in menus, dialogs and panels; subtasks; alerts |
| `pop` | Down 4 px, from 98% | Calendar add form, timeline date label |
| `menu-in` | From 72% | Menus |
| `modal-in` / `modal-out` | From 88% / to 97% | Dialogs |
| `sheet` / `sheet-out` | Up 40 px / down 60 px | Phone dialogs |
| `drawer-in` / `drawer-out` | Full width from the right | Task panel |
| `toast-in` / `toast-out` | 12 px | Messages |
| `hint-in` | From 70% | Badges, hints, empty icons, today's number |
| `grow` / `grow-up` | From zero width / height | Bars / columns, today line |
| `check-pop`, `check-draw`, `liquid`, `liquid-pop` | Tick and fill | Task circles, checkboxes |
| `icon-hop`, `bell-ring`, `nudge` | Hop, ring, shake | Active tab icon, bell, failed save |
| `title-turn` | Slides 14 px | Calendar month title |
| `drop-line` | From 60% width | Drag landing line |
| `search-grow` | From 12% width | Phone search |
| `signin-side` / `signin-up` | 48 px / 72 px | Sign-in sheet |
| `spin`, `orbit`, `shimmer`, `pbtn-run` | Endless | Loading states |
| `page-enter` | Up 8 px | The "choose a new password" card |
| `slide` | 24 px from the right | Nothing any more; replaced by `drawer-in` |

## 10. How to add or change something

**Everything faster or slower**
- Clicks, hovers, menus, panels: the `--dur-*` tokens near the comment "Inertia design & motion system" in `src/index.css`. A few animations have their own times written beside them.
- Page arrivals: `STEP`, `MAX_WAVE` and the seconds in `MOVES`, in `src/entrance.ts`.

**A new page**
- Put it inside `<Swap>` in `src/App.tsx` and use the existing classes (`.page`, `PageHead`, `.panel-card`, `.rows`). It then arrives like the others with no extra code.

**A new kind of card or row**
- Add its class to the matching line in `MOVES`. The first match wins.

**Changing order, filters or status**
- Call `glideTasks()` just before the change. Items need `data-task-id` or `data-sub-id`.

**A new tab bar or switch**
- Put `<Glide />` first inside `.tabs` or `.seg`, and give the chosen item the class `active`.

**A number that counts**
- `<AnimatedNumber value={…} />`

**Framer Motion**
- Use `m` from `framer-motion/m`, not `motion`. The app loads the small version in strict mode, and `motion` components raise an error. Layout features such as `layoutId` are not loaded; use `Glide` for sliding pills.

**Before finishing**
- [ ] Uses tokens, not new colours or times
- [ ] Checked at 390, 820 and 1366 px, with no sideways scrolling
- [ ] Checked with reduced motion on
- [ ] Dragging still works, if it touches tasks
- [ ] This file is updated
