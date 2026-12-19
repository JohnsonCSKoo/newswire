# ui/design-system

**Purpose.** The single token system (colour, type, spacing, radius, elevation, motion) as CSS custom properties, preset stylesheets, anti-FOUC bootstrap, bundled variable fonts, and the base Preact components: Button (primary/secondary pair), Card, Link, Input, Toggle, Tabs, Divider/Separator, Popover, Toast, Skeleton, EmptyState, ErrorState.

**Public API intent.** `tokensToCss(effective): string`, `applyTheme(root: ShadowRoot | HTMLElement, effective)`, components exported from `index.ts`. No violet/lavender in our palette; WCAG AA; visible focus rings; motion off under `prefers-reduced-motion`. Components render inside a Shadow DOM, so styles are injected per root.
