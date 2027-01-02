# KAS UI Design

This document describes the frontend as it is currently implemented. It is a reference for maintaining the existing UI, not a list of aspirational targets. Update it when the corresponding components or interactions change.

## Product and scope

KAS is a personal finance tracker for IDR-denominated income, spending, transfers, categories, scheduled income, and Gmail imports. Users sign in with Google SSO and choose an IANA timezone for dates and reports.

The frontend uses React, TypeScript, Vite, Tailwind CSS, TanStack Router, TanStack Query, Radix-based primitives, Lucide icons, and Sonner toasts. Shared UI primitives live in `frontend/src/components/ui/`; application composition lives in `frontend/src/components/shared/` and `frontend/src/features/`.

### Routes

| Route | Access | Current UI |
| --- | --- | --- |
| `/login` | Public | Google SSO sign-in, optional persistent session, inline error and retry |
| `/auth/callback` | Public | OAuth callback status and redirect handling |
| `/` | Authenticated | Dashboard summary, Gmail import evidence, spending chart, and recent transactions |
| `/transactions` | Authenticated | URL-backed date/search filters and the transaction collection |
| `/categories` | Authenticated | Category search, responsive category rows, and merchant rules |
| `/income-schedules` | Authenticated | Scheduled income list with next/missed occurrence metadata and schedule form |
| `/analytics` | Authenticated | Date range, totals, trend charts, and category breakdown |
| `/settings` | Authenticated | Profile, timezone, starter balance, and Gmail accounts |

Gmail account management is part of Settings. There is no separate Gmail route in the current router.

## Design principles

1. **Make financial state easy to scan.** Use clear headings, aligned amounts, concise labels, and consistent date and currency formatting.
2. **Use semantic theme tokens.** Page components consume the palette through Tailwind classes and CSS variables rather than introducing a separate palette.
3. **Keep the workspace responsive.** Dense tables and sidebars give way to mobile navigation, cards, sheets, and horizontally scrollable content where appropriate.
4. **Show real application state.** Loading skeletons, retryable errors, empty states, pending buttons, and confirmation dialogs are part of the design.
5. **Preserve accessibility.** Use associated labels, semantic headings, keyboard-operable primitives, visible focus states, accessible names for icon actions, and text alternatives for charts.
6. **Reuse shared patterns.** New screens should follow the existing card, form, dialog, sheet, badge, button, and feedback conventions instead of creating one-off controls.

## Visual foundations

### Color and themes

Theme tokens are defined in `frontend/src/index.css`. The light theme is the default; the `dark` class on the root element activates the dark token set. The primary action color is purple. Backgrounds, cards, borders, muted text, sidebar surfaces, and destructive actions all have semantic roles.

| Role | Intended use |
| --- | --- |
| Background and foreground | Application canvas and primary text |
| Card and popover surfaces | Contained content, menus, and overlays |
| Primary | Main actions, active navigation, and selected controls |
| Muted | Secondary text, subtle fills, and supporting information |
| Border and input | Separators, control outlines, and focus treatment |
| Destructive | Errors, delete actions, and negative expense amounts |
| Sidebar tokens | Desktop navigation and account area |

Do not communicate income, spending, status, or validation solely with color. Pair color with a label, sign, icon, badge, or message.

The theme preference is stored under `kas.theme` with `light`, `dark`, or `system` values. `ThemeProvider` resolves the system preference and responds to system changes. The inline script in `frontend/index.html` applies the initial theme before React mounts to avoid a visible theme flash.

`ThemeControl` is an icon trigger, not a row of theme buttons. Its Sun, Moon, or Monitor icon reflects the current preference. Activating it opens a menu with Light, Dark, and System radio items, icons, and a checkmark on the selected item. The trigger has an accessible name such as `Theme: Dark`.

### Typography, spacing, and shape

- Use the existing sans-serif type scale. Page titles are bold and compact; supporting copy uses `text-sm` and `text-muted-foreground`.
- Use Tailwind spacing consistently. Page sections are separated with vertical gaps; cards use internal padding rather than large decorative margins.
- Cards use rounded corners, a subtle border, a card background, and a restrained shadow. The login card is a centered `max-w-[368px]` container with `rounded-2xl`, `p-5`, and `sm:p-6`.
- Primary and secondary actions commonly use pill-shaped buttons. Mobile actions retain comfortable touch targets; dense desktop toolbars may use smaller heights.
- Use Lucide icons at a consistent size. Decorative icons are hidden from assistive technology; icon-only actions have an accessible label and, where useful, a tooltip via `title`.

### Responsive behavior

Tailwind responsive prefixes define the layout changes. The `md` breakpoint is the main application-shell transition; `sm` and `lg` adjust grids, spacing, and content width.

- Desktop uses a fixed left sidebar and a centered main content area with a maximum width of `1280px`.
- Mobile uses a sticky header, bottom primary navigation, and a More sheet for secondary navigation and account controls.
- Grids collapse from multiple columns to one column on narrow screens.
- Transaction and category rows change from desktop tables to mobile cards. Category actions stay visible without horizontal scrolling.
- Forms use the existing responsive Dialog/Sheet pattern: a centered dialog on larger screens and a sheet on small screens.

## Application shell

`frontend/src/components/shared/app-shell.tsx` owns the authenticated layout.

### Desktop

The `w-60` sidebar contains the KAS brand, main navigation, theme control, and account area. Main navigation items are:

- Dashboard
- Transactions
- Categories
- Scheduled income
- Analytics
- Settings

Settings is available in the desktop main navigation, the account menu, and the mobile More sheet. The active destination uses a full border and sidebar accent rather than a side-tab marker. The account menu shows the signed-in email, app version, Settings, and a Logout action with a pending label while the request is running.

### Mobile

The sticky header keeps brand and account context visible. Bottom navigation exposes primary destinations and a More action. The More sheet contains secondary destinations, theme selection, and account actions, and closes after navigation. Safe-area padding is included at the bottom.

### Authentication gate

`ProtectedLayout` loads the current user before rendering protected pages. It provides a loading state, a retryable error state, and a redirect to `/login` for an unauthorized session. The unauthorized listener also clears cached query data so one user's data is not shown to another user.

`AppToaster` is mounted at the application root. Sonner follows the resolved theme and appears at the bottom-right on desktop and bottom-center on mobile.

## Shared UI patterns

### Page headers and cards

Pages use the shared `PageHeader` for a clear title, short description, and aligned actions. Content is grouped into cards or sections rather than placed directly on the canvas. `RowActions` provides consistent ghost edit/delete controls, and `WidgetError` provides a shared retry treatment. Dashboard and analytics widgets have their own titles, descriptions, and state handling.

### Buttons and badges

Use the shared Button variants for primary, secondary, outline, ghost, and destructive actions. Pending actions show progress text or a spinner and prevent duplicate submission. Icon-only edit, delete, sync, and disconnect actions include accessible names.

Badges communicate transaction origin and category kind. Current origin labels are Manual, Gmail, and Scheduled. Category kind labels are Income and Expense.

### Forms and overlays

Forms place labels above controls and show validation next to the relevant field. Invalid fields use `aria-invalid` and associate error text with `aria-describedby` where applicable. Opening an edit form initializes it from the selected record; closing or reopening resets the appropriate draft state.

Dialog and Sheet primitives provide focus management, Escape handling, overlays, titles, descriptions, and close controls. Footer actions are Cancel plus a contextual submit action such as Save, Save expense, Save income, Connect account, or Add schedule.

Destructive actions use `ConfirmDialog`. The confirmation explains the consequence and uses an explicit destructive confirm label; it does not rely on a single icon click to delete data.

### Loading, errors, and empty states

- Use the existing skeleton patterns while initial data is loading.
- Keep retryable request errors visible with a Retry or refetch action.
- Distinguish an empty account from a filtered result with no matches.
- Keep previous rows mounted with `aria-busy` and **Updating results…** while a debounced search or fetch is pending. Never show a false no-match message. On refresh failure, retain previous data with an inline error and Retry.
- Use toast feedback for successful mutations and failures that also need immediate attention. Inline form errors remain beside their fields.

## Route designs

### `/login` and `/auth/callback`

The login page is a centered, single-column card on the application background. It contains the KAS brand, a **Welcome back** heading, supporting copy, and a full-width **Continue with Google** button. While redirecting, the button reads **Redirecting to Google…** and is disabled.

**Stay logged in** is an unchecked-by-default checkbox beneath the sign-in action. Helper copy reads **Stay signed in on this device for 30 days.** The checkbox is disabled while authorization is pending. When selected, the OAuth request includes `stayLoggedIn=true`; when cleared, the request omits the option and retains the standard session behavior.

Sign-in failures appear in an inline error container with a Retry action and also raise an error toast. A session-loading skeleton prevents the sign-in controls from flashing before the current-user check completes.

The callback page presents OAuth progress and failure states. Successful callback handling returns the user to the protected application; failures provide a route back to login rather than leaving a blank screen.

### `/` — Dashboard

The Dashboard header includes an **Add transaction** action. Its content is composed of:

1. `SummaryCards` with the **Income & spending period** dropdown and cards for **Current balance**, **Income**, and **Spending**. Current balance is labeled **All-time IDR balance**. Each card handles loading, request failure, and empty data independently.
2. `GmailImportSummary` with automatic-check timing, current-address import totals, failed-message totals, and the latest successful sync.
3. `SpendingCategoryChart` for the category breakdown using the same **All**, **Today**, **Week**, and **Month** period filter as the cashflow summary. A **Chart type** select offers **Bar chart** (default), **Pie chart**, and **Donut chart**, and appears only when the report has categories to draw. The card description shows the period copy (**All through now**, **Today**, **This week**, **This month**) plus the report date range, the body shows the report total, and empty-state copy follows the selected period with an **Add transaction** action. Categories with zero spending are dropped. Pie and donut views add a text legend with category amounts, and every chart type keeps a screen-reader category table.
4. `RecentTransactions` for a compact view of latest activity and a path into the full transaction page.

The period dropdown offers **All**, **Today**, **Week**, and **Month**, with **Month** as the default. The selected period lives in the URL `period` search parameter and is restored on reload and back/forward navigation; **Month** omits the parameter, and an unknown value falls back to **Month**. **All** includes matching activity through now and excludes future-dated rows. The period control changes the summary and category-report queries; it does not alter recent transactions. Dashboard chart type is component state: it survives a period change but is not stored in the URL and resets on reload. Gmail evidence uses all-time counts for currently connected addresses, labeled **For this address** or **For connected addresses**. It does not claim per-run imports or inherit counts after a mailbox change. Add transaction opens the shared transaction form.

### `/transactions`

The page header contains **Add transaction**.

- **Filter transactions** toolbar inside the results card: single-date, optional search, and **Date order** controls, scope chips, **View all transactions**, and **Back to today** when applicable.

Date defaults to the user's current local date. Search uses a 300 ms debounce and a 100-character limit. Search combines with Date using AND and is sent to the existing transaction list endpoint as the optional `search` query parameter. Date order defaults to **Descending (newest first)**. **Ascending (oldest first)** uses the optional `order=asc` transaction query parameter; descending omits it. Ordering applies to date and ID tie-breaks across search and **Load more** pagination. Filters and date order are stored in the URL and restored on reload and back/forward navigation. **View all transactions** writes the intentional empty `date=` parameter and clears search. **Back to today** removes the date parameter, restores the current local date, and preserves search and date order. The transaction page's category lookup remains unfiltered so row category names stay available while search is active.

The shared transaction collection has two presentations:

- Desktop: a table with **Date**, **Merchant**, **Category**, **Origin**, **Amount**, and optional **Actions** columns.
- Mobile: stacked cards with merchant, formatted date/time, category, origin badge, amount, and eligible actions.

Missing values use **No merchant** and **Uncategorized**. Transfers always use **Uncategorized**, including legacy rows with unknown category IDs. Amounts use the shared IDR formatter and signed income/expense presentation. Edit and delete controls follow the transaction eligibility rules rather than appearing indiscriminately for every origin.

The collection supports **Load more** pagination. Empty states distinguish **No transactions on <date>**, **No transactions match**, and **No transactions yet**. Onboarding with **Add transaction** appears only when both date and search filters are clear. Search empty states offer **Clear filters**, and date-only empty states offer **View all transactions**. Request failures retain a retry path.

The transaction form uses a responsive Dialog/Sheet and includes **Kind**, **Amount**, **Category**, **Merchant**, and **Date and time**. Manual kind choices are income and expense; Gmail rows can also be transfers. Manual transfer creation remains prohibited. Selecting Transfer clears the category and submits `categoryId: null`; transfer rows default to **Uncategorized**. Category uses a searchable combobox with Arrow Up/Down, Home, End, Enter, and Escape support. Validation requires a positive whole IDR amount and a valid date/time. Submit copy reflects the operation and kind, such as **Save expense** or **Save income**.

### `/categories`

The page header contains **Add category**.

- **Filter categories** toolbar inside the results card: optional search control. Search matches active category names and active merchant-rule text after a 300 ms debounce through the existing categories endpoint.

Desktop renders a table with **Category**, **Kind**, **Rules**, and **Actions** columns. Mobile renders one card per category with name, kind, rule summary, applicable rule action, Edit, and Delete visible without horizontal scrolling. Income categories show **N/A** because merchant-rule matching applies to expenses only.

The desktop Rules cell collapses lists after three rules and provides **+N more** / **Show less** controls with an accessible label. Expense rows use **Add rules** for zero rules and **Manage rules (N)** otherwise. The category form and the separate merchant-rules dialog use the shared responsive overlay pattern.

Category forms include name and kind. Expense category forms also support multiline merchant rules. Merchant text is trimmed, normalized case-insensitively, and deduplicated before submission. Rule validation appears inline.

Empty states distinguish **No categories yet** from **No categories match**. Filtered empty results offer **Clear search**; unfiltered empty results offer **Add category**. Create, update, rule, and delete mutations refresh the relevant queries and show toast feedback.

### `/income-schedules`

The page header contains **Add schedule**. Scheduled income is presented in a card list. Each row shows the schedule description, a positive formatted IDR amount, schedule details, and edit/delete icon actions with accessible names and titles. Next payout reads **Due now**, **Next: <date and time>**, or **Next payout unavailable**. A positive missed count shows **N missed since last update** with a tooltip explaining the five-minute grace, the current schedule-update window, and that earlier-day history has no catch-up posting.

The empty state reads **No schedules yet** and provides **Add schedule**. Deleting a schedule requires confirmation and explains that posted transactions keep their history.

The Add/Edit schedule form uses a responsive Dialog/Sheet with **Description**, **Amount**, **Category**, **Day of month**, and **Time** fields. It includes inline validation, cancel/save actions, and pending submission handling.

### `/analytics`

The Analytics header explains that the report covers the selected range. Controls include:

- **Range**, with **This month**, **Last month**, **Last 3 months**, **All time**, and **Custom range**. This month is the default. Last 3 months includes the current calendar month and previous two in the user's timezone. **All time** writes `range=all`, removes custom dates from the URL, and requests `period=all` instead of `from`/`to` for every report. It includes matching transactions through now and excludes future-dated and deleted rows for the signed-in user and the IDR currency.
- **Group by**, with Day, Week, and Month trend grouping. Month is the default; the chosen grouping is stored in the URL `groupBy` parameter and restored on reload.
- **From** and **To** date inputs, shown only for **Custom range**. Custom preserves the current dates.

Invalid or incomplete custom ranges disable all report queries and show field-level errors without skeletons or report requests. Missing bounds name the required start/end input; invalid complete ranges read **Fix the dates to view this report**. The custom range schema requires valid dates, a valid ordering, and a maximum range of 366 days. All time needs no dates and is ready as soon as the user timezone is available. Range and grouping state are stored in the URL and restored on reload and back/forward navigation. Switching from All time to Custom range starts with the current month.

Report content is organized into:

- A two-column totals section on larger screens with **Income** and **Spending** cards.
- **Income trend by …** and **Spending trend by …** charts using the selected grouping.
- A **Spending by category** breakdown.

Widgets reserve skeletons for initial loading, keep previous reports mounted with **Updating results…** during fetches, and offer inline Retry after refresh failures. Placeholder chart titles follow the grouping of the displayed data until the next report arrives. Empty copy reads **No income in this range.**, **No spending in this range.**, or **No category spending in this range.**, so an empty **All time** report shows copy instead of a chart. Trend charts offer **Line chart** (default) and **Bar chart**; category charts offer **Bar chart** (default), **Pie chart**, and **Donut chart**. Pie and donut views include a text legend with category amounts. Multi-point trends show a compact IDR axis and no redundant legend; one-point line trends show a labeled numeric summary, while the bar option renders the point. Chart type and the **Chart**/**Table** view are local component state, not URL state. The table view lists each period or category amount with a total row and a screen-reader caption; chart containers expose `role="img"` with an accessible name, and trend values keep the tooltip.

Trend buckets differ by range. Finite ranges keep the full set of day, week, or month buckets for the range, including zero-amount buckets. **All time** trends return only buckets that contain activity, sorted chronologically. Their reported `from` is the local date of the earliest matching row and `to` is the current local date. An empty **All time** trend returns `points: []` with `from` and `to` both set to the current local date.

### `/settings`

Settings is a stacked card page rather than a tabbed settings interface.

- **Profile** shows the signed-in email as static account information with **Managed by Google sign-in** helper copy.
- **Timezone** provides a searchable timezone combobox and **Save timezone**. The combobox debounces its search input and displays matching zones; a successful save shows a toast.
- **Starter balance** edits the opening IDR balance before recorded transactions. It includes a formatted preview, validation, loading/error handling, and a save action with toast feedback.
- **Gmail accounts** manages imported-email connections within the same page.

#### Gmail accounts

The Gmail card explains that **Credential saved** does not prove a sync. It states **Checks Gmail automatically every minute** and provides **Check status**, which refreshes existing query data without claiming a manual sync. The empty state reads **No Gmail accounts yet**, offers **Connect Gmail account**, and explains **Connect Gmail to import transactions automatically.**

Account rows show the Gmail address, credential/sync status, last attempt, and last successful sync. **For this address** labels all-time active-import and failed-message counts for the current address. Available actions include Reconnect and Disconnect, with accessible names that include the account address. Disconnect requires confirmation. Counts are not per-run values and do not move to a new address after reconnecting with a different mailbox.

The Connect/Reconnect Gmail account form uses a responsive Dialog/Sheet. It contains **Gmail address** (`type="email"`) and **App password** (`type="password"`), plus help text directing users to Google Account security settings. It explicitly says to use a Google app password, not the Google account password. Validation errors are inline, and submit copy changes between **Connect account** and **Reconnect account**.

## Interaction and accessibility rules

- Use one visible label per input and connect it with `htmlFor`/`id`.
- Preserve keyboard operation for menus, dialogs, sheets, segmented controls, and comboboxes.
- Keep focus-visible rings and do not remove outlines without an equivalent focus treatment.
- Give icon-only buttons an `aria-label`; add a `title` when a tooltip is useful.
- Use `aria-invalid` and associated error IDs for invalid fields.
- Use semantic tables, lists, headings, and navigation landmarks.
- Provide chart names and text/table alternatives; do not make color the only way to understand a series. Dashboard category charts keep a screen-reader table, and Analytics report charts offer a **Chart**/**Table** toggle.
- Maintain mobile touch targets and safe-area spacing.
- Close mobile navigation after selecting a destination and restore focus appropriately after overlays close.
- Invalidate or update TanStack Query data after mutations so the displayed financial state remains current.

## Implementation map

| Concern | Current location |
| --- | --- |
| Theme tokens and global styles | `frontend/src/index.css` |
| Initial theme script and document metadata | `frontend/index.html` |
| Routes, authentication gate, and URL filter contracts | `frontend/src/app/router.tsx`, `frontend/src/app/filter-search.ts`, `frontend/src/features/auth/components/protected-layout.tsx` |
| Desktop/mobile shell | `frontend/src/components/shared/app-shell.tsx` |
| Shared page headers, row actions, and widget errors | `frontend/src/components/shared/page-header.tsx`, `frontend/src/components/shared/row-actions.tsx`, `frontend/src/components/shared/widget-error.tsx` |
| Theme preference and selector | `frontend/src/components/shared/theme-provider.tsx`, `frontend/src/components/shared/theme-control.tsx` |
| Toasts | `frontend/src/components/shared/app-toaster.tsx` |
| Confirmation dialogs | `frontend/src/components/shared/confirm-dialog.tsx` |
| Shared buttons, cards, inputs, dialogs, sheets, tables, and badges | `frontend/src/components/ui/` |
| Dashboard | `frontend/src/features/dashboard/components/` |
| Transactions and transaction form | `frontend/src/features/transactions/components/` |
| Categories and merchant rules | `frontend/src/features/categories/components/` |
| Scheduled income | `frontend/src/features/income-schedules/components/` |
| Analytics | `frontend/src/features/analytics/components/` |
| Settings and Gmail accounts | `frontend/src/features/settings/components/`, `frontend/src/features/gmail/components/` |
| Currency, date, and timezone formatting | `frontend/src/lib/format.ts` |

When UI behavior changes, update the relevant section above in the same change. Do not reintroduce removed controls or describe planned behavior as if it were already implemented.
