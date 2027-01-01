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
| `/` | Authenticated | Dashboard summary, spending chart, and recent transactions |
| `/transactions` | Authenticated | Date/search filters and the transaction collection |
| `/categories` | Authenticated | Category search, category table, and merchant rules |
| `/income-schedules` | Authenticated | Scheduled income list and schedule form |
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
- Transaction rows change from a desktop table to mobile cards. The category table retains its columns and uses a minimum width with horizontal scrolling on small screens.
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

The active destination is visually distinguished. The account area shows the signed-in email and a Logout action with a pending label while the request is running.

### Mobile

The sticky header keeps brand and account context visible. Bottom navigation exposes primary destinations and a More action. The More sheet contains secondary destinations, theme selection, and account actions, and closes after navigation. Safe-area padding is included at the bottom.

### Authentication gate

`ProtectedLayout` loads the current user before rendering protected pages. It provides a loading state, a retryable error state, and a redirect to `/login` for an unauthorized session. The unauthorized listener also clears cached query data so one user's data is not shown to another user.

`AppToaster` is mounted at the application root. Sonner follows the resolved theme and appears at the bottom-right on desktop and bottom-center on mobile.

## Shared UI patterns

### Page headers and cards

Pages use a clear title, a short description where helpful, and actions aligned with the header. Content is grouped into cards or sections rather than placed directly on the canvas. Dashboard and analytics widgets have their own titles, descriptions, and state handling.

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
- Do not show stale rows or a false no-match message while a debounced search is waiting for its request.
- Use toast feedback for successful mutations and failures that also need immediate attention. Inline form errors remain beside their fields.

## Route designs

### `/login` and `/auth/callback`

The login page is a centered, single-column card on the application background. It contains the KAS brand, a **Welcome back** heading, supporting copy, and a full-width **Continue with Google SSO** button. While redirecting, the button reads **Redirecting to Google…** and is disabled.

**Stay logged in** is an unchecked-by-default checkbox beneath the sign-in action. It is disabled while authorization is pending. When selected, the OAuth request includes `stayLoggedIn=true`; when cleared, the request omits the option and retains the standard session behavior.

Sign-in failures appear in an inline error container with a Retry action and also raise an error toast. A session-loading skeleton prevents the sign-in controls from flashing before the current-user check completes.

The callback page presents OAuth progress and failure states. Successful callback handling returns the user to the protected application; failures provide a route back to login rather than leaving a blank screen.

### `/` — Dashboard

The Dashboard header includes an **Add transaction** action. Its content is composed of:

1. `SummaryCards` with a cash-flow period dropdown and cards for **Current balance**, **Income**, and **Spending**. Current balance is explicitly labeled IDR. Each card handles loading, request failure, and empty data independently.
2. `SpendingCategoryChart` for the category breakdown, with its own loading and empty presentation.
3. `RecentTransactions` for a compact view of latest activity and a path into the full transaction page.

The period dropdown offers **All**, **Today**, **Week**, and **Month**, with **Month** as the default. **All** includes matching activity through now and excludes future-dated rows. The period control changes the summary query without changing the page's visual structure. Add transaction opens the shared transaction form.

### `/transactions`

The page header contains **Add transaction**.

- Filter bar: single-date and optional search controls. Search combines with Date using AND; View all clears both.

Date initializes to the user's current local date. Search uses a 300 ms debounce and a 100-character limit. Back to today restores the current local date and clears search. Search is sent to the existing transaction list endpoint as the optional `search` query parameter. The transaction page's category lookup remains unfiltered so row category names stay available while search is active.

The shared transaction collection has two presentations:

- Desktop: a table with **Date**, **Merchant**, **Category**, **Origin**, **Amount**, and optional **Actions** columns.
- Mobile: stacked cards with merchant, formatted date/time, category, origin badge, amount, and eligible actions.

Missing values use **No merchant** and **Uncategorized**. Amounts use the shared IDR formatter and signed income/expense presentation. Edit and delete controls follow the transaction eligibility rules rather than appearing indiscriminately for every origin.

The collection supports **Load more** pagination. Empty states distinguish **No transactions yet** from **No transactions match**. The latter offers **Clear filters**; the former offers **Add transaction**. Request failures retain a retry path.

The transaction form uses a responsive Dialog/Sheet and includes **Kind**, **Amount**, **Category**, **Merchant**, and **Date and time**. Kind is a segmented control for income, expense, and transfer. Validation requires a positive whole IDR amount and a valid date/time. Submit copy reflects the operation and kind, such as **Save expense** or **Save income**.

### `/categories`

The page header contains **Add category**.

- Filter bar: optional search control. Search matches active category names and active merchant-rule text after a 300 ms debounce through the existing categories endpoint.

The category table has **Category**, **Kind**, **Rules**, and **Actions** columns. It has a `min-w-[768px]` layout inside a horizontally scrollable container for narrow screens. Rows provide edit and delete icon actions with accessible names.

The Rules cell collapses long rule lists and provides **+N more** / **Show less** controls with an accessible label. Expense categories can have merchant rules; income categories do not use merchant-rule matching. The category form and the separate merchant-rules dialog use the shared responsive overlay pattern.

Category forms include name and kind. Expense category forms also support multiline merchant rules. Merchant text is trimmed, normalized case-insensitively, and deduplicated before submission. Rule validation appears inline.

Empty states distinguish **No categories yet** from **No categories match**. Filtered empty results offer **Clear search**; unfiltered empty results offer **Add category**. Create, update, rule, and delete mutations refresh the relevant queries and show toast feedback.

### `/income-schedules`

The page header contains **Add schedule**. Scheduled income is presented in a card list. Each row shows the schedule description, a positive formatted IDR amount, schedule details, and edit/delete icon actions with accessible names and titles.

The empty state reads **No schedules yet** and provides **Add schedule**. Deleting a schedule requires confirmation and explains that posted transactions keep their history.

The Add/Edit schedule form uses a responsive Dialog/Sheet with **Description**, **Amount**, **Category**, **Day of month**, and **Time** fields. It includes inline validation, cancel/save actions, and pending submission handling.

### `/analytics`

The Analytics header explains that the report covers the selected range. Controls include:

- **Range**, with **This month**, **Last month**, **Last 3 months**, and **Custom range**. This month is the default. Last 3 months includes the current calendar month and previous two in the user's timezone.
- **Group by**, with Day, Week, and Month trend grouping.
- **From** and **To** date inputs, shown only for **Custom range**. Custom preserves the current dates.

Invalid or incomplete ranges disable report queries and show field-level errors. The range schema requires valid dates, a valid ordering, and a maximum range of 366 days.

Report content is organized into:

- A two-column totals section on larger screens with **Income** and **Spending** cards.
- **Income trend by …** and **Spending trend by …** charts using the selected grouping.
- A **Spending by category** breakdown.

Widgets have skeleton loading states and explicit empty copy such as **No income in this range.** Charts include accessible names and tabular/text alternatives for their values.

### `/settings`

Settings is a stacked card page rather than a tabbed settings interface.

- **Profile** shows the signed-in email as read-only account information.
- **Timezone** provides a searchable timezone combobox and **Save timezone**. The combobox debounces its search input and displays matching zones; a successful save shows a toast.
- **Starter balance** edits the opening IDR balance before recorded transactions. It includes a formatted preview, validation, loading/error handling, and a save action with toast feedback.
- **Gmail accounts** manages imported-email connections within the same page.

#### Gmail accounts

The Gmail card explains that **Connected** means a credential is saved; it does not mean email has already been imported. Header actions provide account connection and synchronization. The empty state reads **No Gmail accounts yet** and offers **Connect Gmail account**.

Account rows show the Gmail address, connection/sync status, last attempt, and last successful sync. Available actions include sync and disconnect, with accessible names that include the account address. Disconnect requires confirmation.

The Connect/Reconnect Gmail account form uses a responsive Dialog/Sheet. It contains **Gmail address** (`type="email"`) and **App password** (`type="password"`), plus help text directing users to Google Account security settings. It explicitly says to use a Google app password, not the Google account password. Validation errors are inline, and submit copy changes between **Connect account** and **Reconnect account**.

## Interaction and accessibility rules

- Use one visible label per input and connect it with `htmlFor`/`id`.
- Preserve keyboard operation for menus, dialogs, sheets, segmented controls, and comboboxes.
- Keep focus-visible rings and do not remove outlines without an equivalent focus treatment.
- Give icon-only buttons an `aria-label`; add a `title` when a tooltip is useful.
- Use `aria-invalid` and associated error IDs for invalid fields.
- Use semantic tables, lists, headings, and navigation landmarks.
- Provide chart names and text/table alternatives; do not make color the only way to understand a series.
- Maintain mobile touch targets and safe-area spacing.
- Close mobile navigation after selecting a destination and restore focus appropriately after overlays close.
- Invalidate or update TanStack Query data after mutations so the displayed financial state remains current.

## Implementation map

| Concern | Current location |
| --- | --- |
| Theme tokens and global styles | `frontend/src/index.css` |
| Initial theme script and document metadata | `frontend/index.html` |
| Routes and authentication gate | `frontend/src/app/router.tsx`, `frontend/src/features/auth/components/protected-layout.tsx` |
| Desktop/mobile shell | `frontend/src/components/shared/app-shell.tsx` |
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
