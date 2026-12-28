# FINTR Frontend Design

## Status and sources

This document defines the target UI for the MVP described in [the frontend PRD](../prd-fe.md). Current implementation status is distinct from remaining design targets.

The current vertical slice implements the design tokens, Google login/callback, session guards, responsive authenticated shell, Dashboard summaries/chart/recent transactions, manual transaction create, and automated tests. Dashboard `View all`, additional navigation destinations, other PRD pages, transaction edit/delete, session renewal, and deployment remain targets until their routes and contracts exist. Repository conventions are documented in [AGENTS.md](AGENTS.md). Current styling comes from [src/index.css](src/index.css) and [components.json](components.json).

The PRD is authoritative when references conflict. Use these references for specific patterns, not as feature scope:

- [Copilot Money](https://www.copilot.money/) — summary hierarchy and review patterns.
- [Actual Budget transactions](https://actualbudget.org/docs/tour/accounts/) — transaction density and filtering.
- [Actual Budget schedules](https://actualbudget.org/docs/tour/schedules/) — recurring-item lists.
- [Monarch](https://www.monarch.com/features/tracking/) — reports and mobile transaction grouping.
- [myBCA Financial Diary](https://www.bca.co.id/id/informasi/edukatips/2024/11/07/09/49/fitur-catatan-finansial-bca-untuk-kelola-keuangan) — Indonesian finance terminology and drill-down order.
- [shadcn dashboard](https://ui.shadcn.com/examples/dashboard) — application shell and component composition.

UI copy is English, matching `index.html` and the PRD. Format IDR values with the Indonesian locale. Do not mix Indonesian labels into English navigation.

## Design principles

1. **Finance data first.** Keep balances, amounts, dates, and transaction context visible before decoration.
2. **Calm and readable.** Use neutral surfaces, one teal accent, and balanced density. Avoid visual noise.
3. **Predictable workflows.** Keep filters, primary actions, and confirmation patterns consistent across pages.
4. **Resilient by default.** Isolate loading and errors to the affected widget. Never blank the whole page for one failed request.
5. **Accessible without adaptation.** Support keyboard use, visible focus, readable contrast, and non-color status cues from the start.
6. **Mobile is a different layout.** Use cards and sheets on small screens instead of shrinking desktop tables.

## Visual foundation

Use calm teal with balanced density.

Hex values are the design source of truth. Their implemented light-theme OKLCH equivalents live in `src/index.css`; current neutral tokens and the system font remain the baseline.

### Brand and semantic colors

| Role | Light value | Usage |
|---|---|---|
| Primary | `#0F766E` | Primary buttons, active navigation, links, focus |
| Primary hover | `#115E59` | Hover and pressed primary actions |
| Primary subtle | `#F0FDFA` | Active navigation and selected rows |
| Primary subtle border | `#CCFBF1` | Selected outlines and quiet dividers |
| Primary foreground | `#FFFFFF` | Text on primary buttons |
| Income | `#15803D` | Positive amounts and connected status |
| Income subtle | `#F0FDF4` | Income badges and success messages |
| Warning | `#B45309` | Syncing, pending, and attention states |
| Warning subtle | `#FFFBEB` | Warning badges and inline notices |
| Negative/error | `#B91C1C` | Negative balances, errors, destructive actions |
| Negative subtle | `#FEF2F2` | Error badges and destructive confirmation accents |

Use foreground color with a minus sign for ordinary expenses. Reserve red for negative balances, errors, and destructive actions. Always pair color with a sign, label, or icon.

Use this six-color chart sequence: `#0F766E`, `#1D4ED8`, `#B45309`, `#6D28D9`, `#BE123C`, `#0E7490`. Pair every series with direct labels or a legend. Do not communicate categories by color alone.

Preserve the current neutral values in `src/index.css:50`: background `oklch(1 0 0)`, foreground `oklch(0.145 0 0)`, muted `oklch(0.97 0 0)`, muted foreground `oklch(0.556 0 0)`, and border `oklch(0.922 0 0)`. Preserve `--radius: 0.625rem` from `src/index.css:74`.

Use a 2px `#0F766E` focus outline with a 2px offset. Do not rely on a low-opacity shadow alone.

### Typography

Keep `ui-sans-serif, system-ui, sans-serif` from `src/index.css:9`. Do not add a font package.

| Role | Size and line height | Weight |
|---|---|---|
| Page title | 24px / 32px | 600 |
| Section title | 18px / 28px | 600 |
| Card title | 14px / 20px | 600 |
| Body | 14px / 20px | 400 |
| Metadata | 12px / 16px | 400 |
| Metric value | 24px / 32px | 600 |

Use tabular numerals for metrics, amounts, tables, and charts.

### Spacing and geometry

- Use a 4px spacing base.
- Use 24px desktop page padding and 16px mobile padding.
- Use 20px desktop card padding and 16px mobile card padding.
- Use 16px gaps between cards and 24px gaps between page sections.
- Use 44px desktop transaction rows with 12px vertical padding.
- Use `rounded-lg` for cards, `rounded-md` for inputs, and `rounded-full` for badges.
- Keep surfaces flat with subtle borders. Reserve shadow for modals and sheets only. No gradients.

Design the light theme only. Existing `.dark` tokens remain untouched and no theme toggle is specified.

## Layout and navigation

Use one responsive application shell for authenticated pages. Login and auth callback use a separate centered layout.

| Width | Navigation | Layout |
|---|---|---|
| Below 768px | Bottom navigation | One column, 16px padding, transaction cards, full-screen sheets |
| 768px to 1023px | Bottom navigation | Two-column card grid, 24px padding |
| 1024px and above | 240px sidebar | Three summary cards, fluid content up to 1280px, 24px padding |

### Desktop navigation

Use a fixed 240px sidebar with this order:

1. Dashboard — `/`
2. Transactions — `/transactions`
3. Categories — `/categories`
4. Scheduled income — `/income-schedules`
5. Analytics — `/analytics`
6. Settings — `/settings`

Use 18px Lucide icons and 13px labels. Active items use `#F0FDFA`, `#0F766E`, and a subtle left indicator. Keep the FINTR identity at the top and the user menu at the bottom.

The desktop header contains the page title, page-specific filters, primary action, and user menu. Logout lives in the user menu.

### Mobile and tablet navigation

The bottom navigation contains Dashboard, Transactions, Categories, Analytics, and More. More opens a sheet containing Scheduled income and Settings.

Use a 64px bar plus the device safe-area inset. Add bottom content padding so the bar never covers actions. Keep touch targets at least 44px.

The mobile header keeps the title and primary action. Filters move below it. Use full-screen sheets for forms instead of desktop modals.

## Component patterns

### Components

- Reuse the existing Button variants. Use `lg` for primary desktop actions and `min-h-11` for full-width mobile actions.
- Cards contain a 14px title, optional metadata, and 20px desktop padding.
- Status badges always include text. Map Gmail `ok` to Connected, `syncing` to Syncing, and `error` to Needs attention.
- Origin badges for Manual, Gmail, and Scheduled use neutral outlines.
- Desktop forms use modals up to 520px wide. Mobile forms use full-screen sheets.
- Delete and disconnect actions use a separate confirmation dialog with a clear destructive label.
- Toasts appear bottom-right on desktop and above bottom navigation on mobile. Use them only for successful mutations.

### Loading, empty, and error states

- Initial loading uses skeletons matching the final card, row, or chart geometry.
- Spinners appear only inside pending buttons or syncing status.
- Empty states contain an icon, short explanation, and relevant action.
- Widget errors stay inside the affected card and include Retry. One widget failure must not blank the page.
- Form errors appear inline below the field. General form errors appear above the footer.
- Modal focus is trapped. Escape closes it and focus returns to the trigger.

## Page designs

Authenticated pages use the responsive shell and the shared component states above. Each route keeps its own filters, actions, and request state.

### `/login`

Center a card up to 400px wide. Include FINTR identity, one short product explanation, and one full-width Google SSO button. No marketing hero.

The button shows a pending state while authorization starts and disables duplicate submission. Show authentication failures inline with Retry. This page has no empty state.

### `/auth/callback`

Use the same centered 400px layout for restoring, success, and failure states. On success, continue to the intended authenticated route. Failure includes Retry. Do not render finance data. This page has no empty state.

### `/` Dashboard

- Header: title, manual Refresh, and Add transaction.
- First row: Current balance, Income, and Spending cards. The today/week/month selector affects Income and Spending only. Current balance remains independent of that selector.
- Second row: current-month Spending by category chart. Use horizontal bars for long category names.
- Final row: ten recent transactions with date, merchant, category, origin, and signed amount, plus View all.
- Do not add Net cash flow or Upcoming income cards. They are not PRD requirements.

Every card and chart has independent loading, empty, and error states. Empty recent transactions offers Add transaction. Empty charts explain that the selected period has no data. Widget errors include Retry.

### `/transactions`

- Header: title and Add transaction.
- Filter bar: mutually exclusive month or single-date controls. Do not add search, kind, or category filters.
- Desktop table and mobile cards show date, merchant, category, origin, and signed amount.
- Manual rows expose Edit and Delete. Gmail and Scheduled rows are read-only.
- Use a centered Load more button with `limit` and `offset`. Do not show total pages.

Loading uses transaction-row skeletons. The empty state offers Add transaction. List and mutation errors include Retry or inline form errors as appropriate. Delete uses the shared confirmation dialog.

### Transaction form

Use the shared modal or full-screen sheet for manual create and edit workflows.

Order fields as kind, amount, category, merchant, postedAt, then currency helper. Kind is a segmented Income/Expense control. Category options filter by kind. Amount shows an IDR preview. Currency is fixed helper text, not an editable input.

Footer actions are Cancel and Save. Save disables while pending. Show field errors inline and general submission errors above the footer. Preserve entered values after a failed submission.

### `/categories`

Use separate Income and Expense sections. Each row shows name and Edit/Delete actions.

Add category opens a modal with kind and name only. Preserve input after duplicate or in-use errors. Require delete confirmation. Do not add colors, icons, reordering, or bulk assignment.

Loading uses row skeletons in each section. An empty section explains that no categories exist and offers Add category. Request failures stay in the affected section with Retry; form failures remain inline.

### `/income-schedules`

Use a list or table with description, category, amount, day, time, and actions. Manual schedule rows expose Edit and Delete.

The form contains description, amount, income category, dayOfMonth, and timeOfDay. Place this helper beside dayOfMonth: “If the selected day does not exist, posting occurs on the last day of that month.” Show the user's timezone beside timeOfDay. Do not show next occurrence unless the backend supplies it.

Loading uses row skeletons. The empty state offers the schedule form. Request errors include Retry, and form errors appear inline. Delete uses confirmation.

### `/analytics`

- Filter bar: from date, to date, and grouping.
- Summary: income and spending totals.
- Charts: income/spending trends and a horizontal category breakdown.
- Each chart has a Chart/Table toggle. The table is the accessible alternative.
- Default to the current month. Validate required date pairs, reversed ranges, and ranges over 366 days inline.
- Do not include previous-period comparison or make Sankey the primary chart.

Summary and chart loading use matching skeletons. Empty results explain that the selected range has no data. Each failed widget includes Retry without clearing valid filters.

### `/settings`

Use one column up to 768px with four cards in PRD order: Profile, Timezone, Starter balance, Gmail accounts.

Profile shows read-only email. Timezone uses an IANA selector. Starter balance uses the IDR amount pattern.

Gmail rows show status, last successful sync, Reconnect, and Disconnect. The Gmail form contains email and app password, explains that SSO and import credentials are separate, and links to [Google's app-password instructions](https://support.google.com/accounts/answer/185833). Clear the password after submission settles. Never show raw email content.

Settings cards use independent loading and error states. Save buttons disable while pending and show inline failures. An empty Gmail list presents the connection form. Disconnect uses confirmation; connection failures remain inline and clear the password.

## Data display and charts

### Money and dates

- Format IDR with `Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 })`.
- Show examples such as `Rp 12.500.000`, `+Rp 8.500.000`, and `−Rp 250.000`.
- Amount inputs accept digits only and show a formatted IDR preview. Submit integer IDR, never floating-point values.
- Format dates in English with the user's IANA timezone, for example `27 Dec 2026`. Use 24-hour `HH:mm` for times.
- Show the active timezone in Settings and beside scheduled-income time fields.

### Charts

Use Recharts through shadcn chart primitives. The Dashboard uses horizontal bars for category breakdowns; simple line or bar charts are the targets for trends. Do not make Sankey the primary visualization.

Pair every series with direct labels or a legend. Provide a Chart/Table toggle for analytics charts so the same data has a text alternative. Keep chart loading, empty, and error states independent from other widgets.

## Accessibility

- Meet WCAG 2.2 AA contrast for text, icons, focus indicators, and control boundaries.
- Keep a visible 2px `#0F766E` focus outline with a 2px offset on every interactive element.
- Support complete keyboard operation, including navigation, filters, tables, dialogs, and charts.
- Trap focus inside modals and sheets. Escape closes them and focus returns to the trigger.
- Give every input a persistent label. Associate inline errors and helper text with the field.
- Keep mobile action targets at least 44px by 44px, including icon-only buttons.
- Provide text alternatives for charts through direct labels, legends, and the Chart/Table toggle.
- Pair every income, expense, status, and category color with a sign, label, or icon. Never communicate meaning by color alone.

## Reference mapping

| Reference | Adopt | Do not copy |
|---|---|---|
| [Copilot Money](https://www.copilot.money/) | Summary hierarchy, readable review and status patterns | Assistants, budgets, personalities, marketing art |
| [Actual Budget](https://actualbudget.org/docs/tour/accounts/) | Transaction density, filters, schedule lists, graph/table toggle | Reconciliation, import formats, rules engine, excessive columns |
| [Monarch](https://www.monarch.com/features/tracking/) | Cashflow reporting, mobile date grouping, recurring list patterns | Sankey as primary, investments, net worth, draggable widgets |
| [myBCA](https://www.bca.co.id/id/informasi/edukatips/2024/11/07/09/49/fitur-catatan-finansial-bca-untuk-kelola-keuangan) | Period → category → detail drill order and cashflow terminology | Tutorial prose, legal footer, inconsistent feature names |
| [shadcn dashboard](https://ui.shadcn.com/examples/dashboard) | Sidebar, KPI cards, chart cards, tables, Recharts composition | Fake KPIs, drag/drop, document columns, mandatory four-card row |

## Implementation notes

`src/index.css` implements the teal light-theme tokens while preserving the neutral baseline, radius, system font, and existing `.dark` block. Generated shadcn primitives live under `src/components/ui/` through the existing `components.json` configuration.

Extend the current router and feature modules according to the PRD. Treat pages and navigation items not listed in the current-status section as targets, not implemented functionality.
