# PennyWise UI and UX improvement plan

Make PennyWise easier to scan and operate across screen sizes. Start with the Transactions screen from the supplied screenshot, then apply the same controls, layout rules, and feedback to the rest of the app and the features planned for Phases 2–5.

## In scope

- Show the correct statement format beside row counts in Import History.
- Give Income and Expense the same pill shape, typography, and spacing, with separate semantic colors.
- Give controls a clear hierarchy and let their grouping, padding, and density respond to the available space.
- Audit shared components and every user-facing route for layout, keyboard and touch interaction, light and dark themes, and loading, empty, error, and success states.
- Define how Budgets, Scheduled Bills, Monthly Review, and Accounts will use those patterns as each feature ships. Follow the feature order and behavior in the [product roadmap](./product-roadmap.md).

## What the review found

| Location | Finding |
| --- | --- |
| `app/(dashboard)/transactions/imports/ImportHistory.tsx:67` | All batches say “CSV rows.” The production synthetic PDF batch saved and reconciled correctly, but took this label. |
| `app/api/statement-import/route.ts:231` and `lib/import-review.ts:99` | The confirmation already identifies PDF requests. The saved batch summary records counts and totals without the import format, so history cannot distinguish all existing batches. |
| `app/(dashboard)/transactions/_components/TransactionTable.tsx:112` | Expense receives a background tint. Income receives only a text color. The same cell renderer serves the Transactions and imported-batch views. |
| `app/(dashboard)/transactions/_components/TransactionTable.tsx:196` and `:212` | Filters and actions wrap as space runs out. In the screenshot, date, category, type, sorting, columns, export, and history compete for attention before the rows. |
| `components/ui/button.tsx:22` and `components/ui/date-range-picker.tsx:67` | Some controls already get smaller at wider breakpoints. Several size variants share a height and have local overrides, so size changes alone will leave the toolbar hierarchy unclear. |

## Proposed design

### Import History labels

Persist an optional `sourceFormat` value of `csv` or `pdf` in the existing batch result JSON when confirmation creates the batch. The server can derive it from the validated request that already identifies PDFs. New batches show “3 PDF rows” or “3 CSV rows,” with a singular label for one row. Store the format with the confirmation result so its history entry and retries remain consistent. Keep raw files, original filenames, and passwords out of history.

Existing batches need a safe fallback. Use “3 statement rows” when the stored format is absent or unrecognized. Apply a targeted backfill only where an authoritative record establishes the source, such as the verified synthetic pilot PDF batch. Counts, dates, amounts, and request hashes cannot reliably identify a format. Preserve historical counts and totals, and verify that confirmations made before the change still replay successfully.

### Transaction badges and shared controls

Use a shared, non-interactive transaction badge for Income and Expense on mobile rows, desktop tables, and imported-batch details. Give both badges the same padding and restore the original medium corner radius (`rounded-md`). Pair each text color with a theme-specific tint, retain the visible label, and measure contrast in light and dark themes.

Extend the existing shadcn-style Button and Badge variants and reuse the app’s Radix menus, sheets, and dialogs. Use the json-render shadcn component vocabulary for any review prototype, with a small catalog of Button, Badge, Stack, DropdownMenu, and Drawer if a JSON prototype is useful. Keep the production app on its existing React components and interaction state.

Give primary, secondary, and utility actions their own emphasis. Use compact desktop spacing where it improves scanning, and keep a 44 by 44 CSS pixel hit area for touch controls as a PennyWise design target. Allow long labels to wrap where needed, keep keyboard focus visible, and preserve meaningful text for icon actions. Keep the Geist typography, tabular currency figures, and light and dark themes as the basis for a calm finance workspace. Use motion for state changes such as opening a filter sheet or completing an import, and honor reduced motion.

### Responsive Transactions layout

| Available space | Proposed layout |
| --- | --- |
| Narrow phone | Date range on its own line. Show **Filters** with the active count and **Import Statement** as the primary action. Group Category, Type, and Sort inside Filters. Put **Import History**, **Columns**, and **Export CSV** under **More**. |
| Tablet or compact desktop | Keep date and frequently used filters grouped. Separate the import action from utilities, and use More whenever a second row of small controls would crowd the list. |
| Wide desktop | Keep date, Category, and Type together. Use sortable table headers where available. Keep Import Statement prominent and give history, export, and column controls quieter treatments. |

Keep **View Imported Transactions** available directly on the confirmation screen so users can open the saved batch in one step. In the compact list, put category and amount on the first line, date and type on the next, and anchor the row menu to a consistent edge. Keep descriptions and long currency amounts readable. Use the same filter, sort, visibility, and export state across viewport changes. Keep focus order aligned with the visible layout and preserve the way users return from batch details.

## Design for roadmap phases 2–5

Use the Phase 1 UI fixes to establish the shared month and date controls, badges, review screens, and links into filtered Transactions. Finalize each new screen when its roadmap phase starts. Keep navigation limited to features users can open, and preserve the visible period and filters when they drill into transactions and return.

| Phase | Proposed experience | What to verify |
| --- | --- | --- |
| **2 · Monthly category limits** | Show a month picker and a list of expense categories with **spent**, **limit**, and **left** or **over**. Let users open the matching purchases, set or edit a limit, and explicitly copy limits to the next month. Give categories without a limit a clear action. Show an archived category’s historical limits where relevant. Use text alongside progress bars. | A ₹500 grocery limit with ₹420 spent shows ₹80 left. One more ₹100 expense shows ₹20 over. The detail link opens the same category and month. Changing months, deleting a transaction, and recreating a same-name category preserve the correct totals and history. |
| **3 · Upcoming bills and income** | Use an agenda sorted by due date on phones and offer a calendar layout where there is enough room. Visually separate **Upcoming** from **Posted**. Show expected amount and due date, and put **Confirm**, **Match Existing Transaction**, and **Skip** on the occurrence review. Keep **Pause Schedule** with schedule settings. Reuse the import match preview to show the transaction the user is about to link. | A scheduled bill has no effect on recorded totals until approved. Matching an imported payment and confirming from two tabs each counts the payment once. A bill scheduled for the 31st displays the last day in a shorter month and returns to the 31st when available. |
| **4 · Monthly review** | Show the comparison periods beside the totals, with equivalent dates for partial months. Prioritize the categories with the largest changes and link each change to the transactions that explain it. Label **Posted**, **Planned**, and **Estimated After Upcoming Bills** separately. Pair charts with readable values and an accessible list or table. | A partial-month comparison uses equivalent periods. Every reported change reconciles to its linked rows. No prior activity has a useful empty state. When a bill is paid, the estimate updates without counting it twice. If the transaction list moves to server pagination, filtered export still includes all matches. |
| **5 · Accounts and transfers** | Show the selected account or **All Accounts** in balances, Transactions, and relevant reports. Let users choose the destination account before reviewing a statement and show it again before confirmation and in Import History. Give **Transfer** its own badge and a review with source account, destination account, date, and amount. Make opening balances visible during account setup and reconciliation. | Existing transactions are traceable to the default account after migration. A ₹200 transfer changes both account balances while combined income and spending stay the same. Editing or deleting a transfer updates both sides. An import’s account stays clear throughout review, save, and history. |

Shared controls should carry the right context for each phase. Phase 2 purchase links carry month and category. Phase 3 matches identify the posted transaction. Phase 4 drill-downs preserve the comparison period. Phase 5 adds an account filter and gives transfers their own transaction type. Add those inputs where each phase needs them.

## Proposed delivery sequence

1. **Fix history accuracy.** Save the source format, render known and unknown labels, and verify CSV, PDF, legacy history, and idempotent confirmation retries. Check the production pilot batch after the fix is deployed.
2. **Fix shared controls and Transactions.** Add the matching type badges and control variants. Validate a phone, the screenshot-sized layout, and a wide desktop before adopting the patterns elsewhere.
3. **Apply the patterns across the app.** Review the surfaces below, document remaining route-specific issues, and fix shared causes before adding per-screen overrides.
4. **Run cross-app regression checks.** Verify the main tasks with synthetic data in the browser, then smoke-test signed-in imports on the pilot account.
5. **Extend the patterns with each roadmap release.** Before implementing Phases 2–5, walk through that phase’s example on phone and desktop. Add its checks to the release and rerun the shared flows it touches.

| Surface | Checks to run |
| --- | --- |
| Dashboard and reports | Group date controls and main actions, align currency values, and keep chart legends, exact values, and loading and empty states legible. |
| Transactions, import dialogs, history, and batch details | Exercise filtering, sorting, export, keyboard navigation, and CSV and PDF import from preview through save and history. Keep password errors, retry, and duplicate decisions clear. |
| Manage and transaction or category dialogs | Align control variants, labels, inline validation, focus return, save progress, and destructive confirmation. |
| Navigation, onboarding, and sign-in | Check the active route, mobile menu, theme and account controls, readable form labels, and route focus. Retain the existing Clerk sign-in flows. |

## Acceptance checks

- An unlocked and a password-protected synthetic PDF produce the same normalized rows. New PDF and CSV history labels reflect the saved format. Legacy records remain readable, and a replay does not add a second batch.
- Test layout at 320, 375, 768, 1023, 1024, and 1440 CSS pixels, plus 200% browser zoom and phone landscape. Check long labels, large currency values, visible focus, and horizontal overflow.
- On phones, open **More** by touch and keyboard. Verify that Import History, Columns, and Export CSV work from the menu, and that confirmation still links directly to the saved batch.
- Check both themes, keyboard-only operation, touch, and reduced motion. Verify badge text contrast and control focus, dialog focus return, and accessible names for icon and overflow controls.
- Exercise loading, empty data, network error, success, and confirm-in-progress states. Keep control placement stable while requests resolve. Run lint, type checks, the import integration suite, and targeted browser regressions.
