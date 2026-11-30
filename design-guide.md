# Refactoring & UI/UX Guidelines

This document defines how the application should be structured, refactored, and extended.

The goal is to build a **clean, maintainable, and highly consistent system** — both in code and user experience.

---

## 1. General Principles

- Follow **DRY**, **YAGNI**, and **clean code** principles  
- Prefer **small, focused functions and components**  
- Use **clear, domain-driven naming**  
- Optimize for **readability and long-term maintainability**, not cleverness  

---

## 2. Behavior & API Changes

Refactoring is allowed to change behavior, APIs, and data flow — but only intentionally.

### Allowed

- Simplifying data flow  
- Improving architecture  
- Making behavior more predictable or correct  
- Improving developer experience  

### Required for every change

- Explain **what changed**  
- Explain **why it is better**  
- Mention **possible side effects**  

---

## 3. Architecture Rules

### Separation of concerns

- **React components**
  - UI only (rendering + minimal orchestration)  
  - No business logic  

- **Business logic**
  - Must live in `src/lib/<domain>`  
  - Must be testable in isolation  

- **Shared logic**
  - Goes into `src/lib/shared`  

### Constraints

- No circular dependencies  
- Keep domain boundaries clean  
- Avoid cross-domain leakage  

---

## 4. Design System (Critical)

The UI must be built as a **consistent, reusable design system**.

### Approach

Always build from smallest to largest:

1. Typography (text, headings, labels)  
2. Basic elements (buttons, inputs, badges/chips)  
3. Composed components (cards, forms, modals, lists)  

### Rules

- If a UI pattern appears more than once → it must become a reusable component  
- The same UI element must always use the same component  
- No one-off styling in pages  

### Goal

Changes to a component must propagate everywhere automatically  

---

## 5. SeniorNet UI/UX Principles (Mandatory)

The application should feel like a simple appliance, not a complex website.

### High contrast everywhere

- All content must be readable in bright environments  
- Avoid low-contrast greys for important information  

### Home is always one action away

- The user must never feel lost  
- Avoid deep navigation and hidden flows  

### Home button consistency

- Same label, icon, position, and behavior everywhere  

### Accessibility is the default

- Large text and touch targets  
- Clear focus states  
- Screen reader and keyboard support where applicable  

### Adjustable font size

- Must be available in the UI  
- Must be immediate and persistent  

### One primary action per screen

- Avoid competing actions  
- **The primary action belongs next to its input, not in the page header slot.**
  The header slot is for what the screen is for; a reload button there competes
  with reading. `/sbb` searches from the form, `/news` and `/video` reload from
  the secondary slot.
- An icon-only control is not a labelled action. `ui/icon-button.tsx` exists for
  compact tool actions and always shows text; use it rather than an icon with an
  `aria-label`. Universal controls are the exception: map zoom `+` / `-` are
  already 68px, understood everywhere, and labelling them would occlude the map.

### Calm, human wording

- Use simple, reassuring language  
- Avoid technical jargon  

### No dark patterns

- No ads, traps, or manipulative UI  

### Mistakes must be recoverable

- Provide undo, cancel, or safe fallback options  

### No unbounded navigation

The old rule here read "no external links". It was vacuous and it was wrong.
Vacuous because `src/` contains no `target="_blank"` and no `window.open`
anywhere, so there was nothing to forbid. Wrong because the shipped kiosk links
out on purpose: eBanking is a tile, because the alternative is the person not
banking.

The danger was never the link. It is an unbounded browser. These are the four
conditions the kiosk actually enforces, and the ones a new destination has to
meet:

- **Registrable-domain allow-listing.** `TabletProfile.isAllowed` admits a host
  only if it or its registrable domain is listed. Anything else is refused in
  `shouldOverrideUrlLoading`, and `setSupportMultipleWindows(false)` means no
  page can open a second one.
- **No address bar.** There is nowhere to type a destination.
- **Home always present and first.** `renderRail` adds it before any site tile.
  It is how somebody gets back from a bank page.
- **No device permissions for third-party origins.** `onPermissionRequest`
  grants the camera and microphone to internal hosts only, and denies everyone
  else -- a prompt is a question this user cannot be expected to answer.

### Hide complexity

- Technical details must not appear in the main UI  

---

## 6. Design Implementation Rules

This section defines concrete defaults. These are not suggestions.

### Typography

- Use the following font stack everywhere:

```css
font-family: 'Atkinson Hyperlegible', Arial, Helvetica, Verdana, sans-serif;
```

- Use relative units (`rem`) only for font sizes  
- Base font size must be at least 1rem (16px equivalent)  
- Body text should default to 1.125rem – 1.25rem  
- Line height must be >= 1.5 **for body copy and any text that wraps.** Taken
  literally this rule obliged "fixing" every button (1.2) and heading (1.1),
  which is why it was being ignored rather than followed. Single-line labels
  are exempt; the moment text can wrap to a second line, 1.5 applies.

### Type scale tokens

`--type-scale` multiplies into every `--fs-*` token, so these are the sizes of
things relative to each other, not absolute sizes:

| Token | Value at scale 1 | Use |
|---|---|---|
| `--fs-xs` | 1rem | Badges, chips, metadata. **Never body copy.** |
| `--fs-sm` | 1.125rem | Secondary copy, subtitles, helper text. |
| `--fs-base` | 1.25rem | Body. |

The `A` / `A+` / `A++` control sets `--type-scale` to 1, 1.2 and 1.45. **The
default is index 1, i.e. 1.2** -- the middle size, not 1.0. Anything checked
only at the default has been checked at neither end.

The `A` / `A+` / `A++` buttons themselves use inline **px** on purpose, and
should keep doing so: a size picker has to show absolute sizes, and `rem` is
exactly wrong where the values must not scale with the thing they control.

### Rules

- Do NOT use:
  - thin font weights for important text  
  - long ALL CAPS text  
  - italics for critical content  

---

### Colors & Contrast

- Text contrast must meet WCAG AA (4.5:1)  
- Prefer near-black text on white or warm-white backgrounds  
- Never use light grey text for important information  

### Color usage rules

- Color must NEVER be the only way to convey meaning  
- Always combine with text, icons, or labels  
- An icon plus a `title` attribute does **not** count. `title` never appears on
  a touchscreen, and on a `<span>` it is not reliably announced either. If the
  state has a word, put the word on the screen.

---

### Layout

- Prefer single-column layouts  
- Avoid dense UI  
- Use consistent spacing  

---

### Interaction

- **Senior-facing minimum touch target: `--tap` (4rem).** A px floor under a
  scaling type system defeats itself -- at A++ the person who most needs a big
  target would get 1.45x text in a fixed 44px box. Size senior-facing controls
  in rem so they grow with the text.
- **44x44px is the hard floor, and applies to persistent chrome.** The top bar's
  `A` / `A+` / `A++` buttons and the Home link sit between 44 and 64px
  deliberately: forcing the bar to 64px cascades into six `calc()` expressions
  across four files, and chrome that grows with the text it controls is a
  worse trade than chrome that stays put.
- **Must work without hover**, and must not keep hover state after a tap. Only
  `.sn-app-tile:hover` needs neutralising under `@media (hover: none)` -- it is
  the one hover rule that moves something, and a tile left lifted claims to be
  open. The remaining 66 hover rules only shift colour; blanket-disabling them
  would cost the pointer-driven backoffice its feedback for nothing.
- **Disabled must look disabled.** `cursor: not-allowed` does not exist on a
  touchscreen; use `opacity`. Every correctly-guarded button is a lie until it
  does.
- Focus states must be clearly visible  

---

### States

- Always support:
  - loading  
  - error  
  - empty  

- Always explain what is happening and what the user can do  

---

## 7. Component Design

- Components must be reusable, composable, and clearly scoped  

### Rules

- One component per file  
- Styling lives inside the component  
- Clear and minimal props API  
- Explicit variants (size, state, color)  

---

## 8. Styling

- No scattered Tailwind classes across pages  
- No inline duplication  
- Use consistent tokens for:
  - colors  
  - spacing  
  - typography  

### Known traps

Two things about this codebase will waste a day each if you meet them by
surprise. Neither is a rule to follow; they are facts to know.

**The duplicated stylesheets.** `src/components/app-provider.module.css` (126
global classes) and `src/components/ui/seniornett.module.css` (75) define **63
of the same classes** at identical specificity with different values --
`.sn-button`, `.btn`, `.app-title`, `.sn-page-subtitle` and more. Both apply:
`app-provider.tsx` wraps the tree in its scope, and `.scope { display: contents }`
lets descendants through. The tie is broken by bundle emission order, and
app-provider is emitted first, so **`seniornett.module.css` wins** on every
duplicated property. Editing the other copy is a silent no-op. Do not
deduplicate them as a drive-by; it is its own piece of work.

**`.btn` inside a CSS module is a *local* class.** Written bare it compiles to
a hash and matches nothing. `:global(.some-row) .btn { … }` is dead code that
looks correct. It must be `:global(.some-row) :global(.btn)`. Two rules in
`messaging-social.module.css` sat dead this way for as long as they existed, so
the call buttons were 60px where the rule asked for 72.

**`@ts-nocheck` on 21 files.** `tsc --noEmit` exits 0 without looking at them,
which includes most of the screen components. A prop threaded into one of those
files can be dropped silently and render nothing. Verify by forcing the failure
path, not by reading the code and trusting the typechecker.

Measured, so nobody has to guess at the cost: stripping the pragma from all 21
produces **446 errors**, and not one of the files is clean. The heaviest are
`audio-screen.tsx` (79), `map-screen.tsx` (74), `social-hub-screen.parts.tsx`
(56) and `social-hub-screen.tsx` (55). This is a typing project to be scheduled,
not a pragma to delete in passing -- and emphatically not something to bundle
into a release.

---

## 9. Refactoring Process

1. Analyze the entire codebase  
2. Identify issues  
3. Propose a plan  
4. Refactor in small steps  
5. Verify after each step  

---

## 10. TypeScript Rules

- No `any` unless necessary  
- Prefer explicit types  
- Avoid unsafe assertions  
- Use strict null handling  

---

## 11. Data & Side Effects

- Prefer pure functions  
- Isolate side effects  
- Avoid hidden mutations  

---

## 12. Structure

- One component per file  
- Organize by domain  

---

## 13. Naming

- Use full, descriptive English names  
- No abbreviations  

---

## 14. Definition of Done

- No duplication  
- Consistent UI  
- Reusable components  
- UX principles applied  
- Testable logic  
- Readable code  

---

## 15. Guiding Principle

> Prefer **simple, clear, consistent** solutions over clever ones.
