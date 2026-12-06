# MVP TODO

Build the MVP from `system-design.md`. Check items in order.

## 1. Setup

- [ ] Create one Cloudflare Worker that serves the web page, runs the email check, and handles queued jobs.
- [ ] Create the D1 database and queue.
- [ ] Create the tables: users, Gmail connections, raw emails, accounts, transactions, transfers, categories, and sync state.
- [ ] Add database migrations.
- [ ] Deploy the app to Cloudflare.

## 2. Users and login

- [ ] Put the app behind Cloudflare Access.
- [ ] Allow only invited email addresses.
- [ ] Create a user record on first login.
- [ ] Add a user ID to every table that holds user data.
- [ ] Make every database read filter by the logged-in user.
- [ ] Test that one user cannot see another user's data.

## 3. Accounts and transactions

- [ ] Add accounts for banks, wallets, and cash.
- [ ] Add manual income and expense entry.
- [ ] Add categories.
- [ ] Add transfers between the user's own accounts.
- [ ] Keep one row per account movement.
- [ ] Use a transfer link for the two sides.
- [ ] Use a negative amount for spending and a positive amount for income.
- [ ] Do not count transfers as income or expense.
- [ ] Store amounts as whole rupiah.
- [ ] Store dates in UTC and show them in WIB.
- [ ] Add a monthly income and expense summary.
- [ ] Add per-user CSV export.
- [ ] Warn when a manual entry looks like an imported transaction.

## 4. Gmail connection and polling

- [ ] Add Gmail sign-in for each user.
- [ ] Save each user's Gmail connection key encrypted.
- [ ] Delete the key when the user disconnects Gmail.
- [ ] Add a setup step to create Gmail filters that label BCA and ShopeePay mail `finance`.
- [ ] Run a scheduled check every minute.
- [ ] Add one Gmail check job per user to the queue.
- [ ] Read new messages since the last saved position.
- [ ] Save the original email in D1. Cap the size.
- [ ] If the email is over the cap, keep the Gmail message ID and re-fetch it later.
- [ ] Use the email ID to skip the same email twice.
- [ ] Re-read recent mail if the saved position is too old.
- [ ] Show an error for a user whose Gmail connection fails, without stopping other users.

## 5. BCA email reader

- [ ] Read the BCA email as HTML, not plain text.
- [ ] Only accept emails with status `Successful`.
- [ ] Read the date as WIB.
- [ ] Read amounts like `IDR 15,900.00` as whole rupiah.
- [ ] Use a negative amount for payments and a positive amount for credits.
- [ ] Read the merchant, description, and source account.
- [ ] Match the source account by its masked number.
- [ ] Use the reference number as the transaction ID.
- [ ] Do not treat `Acquirer: SHOPEEPAY` as a ShopeePay payment.
- [ ] Mark emails with missing or bad fields for review.
- [ ] Add tests with the redacted BCA sample.

## 6. ShopeePay email and PDF reader

- [ ] Find the PDF attachment in the ShopeePay email.
- [ ] Read the PDF text from the saved email with `unpdf`.
- [ ] Read the order number, product, date, and amount.
- [ ] Use the product name as the description.
- [ ] Use `ShopeePay` as the merchant.
- [ ] Read amounts like `Rp12.000,00` as whole rupiah.
- [ ] Use a negative amount for the purchase.
- [ ] Read the PDF date as WIB and check it against the email date.
- [ ] Treat the email and PDF as one transaction, not two.
- [ ] Use the order number as the transaction ID.
- [ ] Link the transaction to the user's ShopeePay account.
- [ ] Do not assign a different funding account without proof.
- [ ] Do not use the phone number or serial number as transaction fields.
- [ ] Limit PDF pages, image size, and run time.
- [ ] Do not turn PDF pages into images, and do not use image scanning.
- [ ] Mark missing or unreadable PDFs for review.
- [ ] Add tests with the redacted ShopeePay sample.

## 7. Review and status

- [ ] Show emails and transactions that need review.
- [ ] Let the user confirm or edit them.
- [ ] Show the time since the last email, how many were read, and how many could not be read.
- [ ] Flag a source that has no new email for too long.
- [ ] Do not log personal data or card numbers.

## 8. Finish and check

- [ ] Test duplicate emails are skipped.
- [ ] Test duplicate transactions are skipped.
- [ ] Test transfers do not change income or expense totals.
- [ ] Test amounts and dates for both email readers.
- [ ] Test a failed read goes to review.
- [ ] Turn on D1 backups.
- [ ] Set the Gmail app ID, app secret, and encryption key in Cloudflare.
- [ ] Run one real BCA email and one real ShopeePay email through the full flow.
