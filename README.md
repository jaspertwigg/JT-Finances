# JT Finances

An app for tracking the income, costs, tax and receipts of two side businesses under one ABN. It runs in Microsoft Edge on a Windows 11 laptop.

**Open it:** https://jaspertwigg.github.io/JT-Finances/

Your data stays in a folder on your laptop. This public repository holds only the app's code. Never put real statements, receipts or backups in it.

This app is a record keeper, not an accountant. Check the figures and the tax questions with yours.

## First-time setup

1. **Make a data folder.** Open File Explorer, choose This PC, then the C: drive. Make a new folder called `JT Finances`. Avoid Desktop, Documents and Pictures, because OneDrive often copies those to the cloud.
2. **Open the link above in Edge.**
3. **Install it.** In Edge's menu (the three dots), look for Apps, then "Install this site as an app". It will appear in your Start menu.
4. **Open JT Finances from the Start menu** and click "Choose my data folder". Pick the folder from step 1 and allow Edge to save changes to it.
5. **Set your tax percentage** under Tax & GST.
6. **Make your first backup** (see below).

To practise first, choose "Look around first with made-up data".

If Edge later asks for permission to open the folder, choose "Allow on every visit" if it's offered.

## Importing

**Westpac:** in Online Banking go to Overview, Exports and reports, then Export under Transactions. Choose your business account, CSV format and day/month/year dates.

**Stripe:** in Reports open Balance (or Payout reconciliation) and download the Itemized CSV.

Then open Import in the app and drag the file in. You see every line before it's added.

- Overlapping dates are fine. Lines already imported are skipped.
- Import both files. Stripe's shows each full sale and its fee. The lump sums Stripe pays into your bank are not counted again.
- If a bank line matches a cost you typed in, the app offers to join them.
- If you import the wrong file, use Undo under Past imports.

## Labelling

Open Transactions, then "To label". Click the business each line belongs to. The app remembers your choice for that payee.

- **Split or edit** shares a cost by percentage. Anything under 100% is treated as personal.
- **Not business** is for personal spending, tax payments, and moving your own money in or out.

## Invoices

Open Invoices and click **New invoice**. Fill in the form and click **Make invoice**. The PDF goes to your Downloads folder, ready to email. A copy of every invoice is kept in your data folder and included in your backups.

- **Invoice numbers** count up from your last invoice. Your own details are remembered too.
- **Earlier invoices:** drag the PDF on to the Invoices screen. The app fills in the details from it for you to check, then keeps the PDF as it is. It reads your own invoice design best. With a scan or another design you may need to type some of it in.
- **Repeat clients:** start typing the name and pick it to fill in the rest. "Use again" on an old invoice copies all of it.
- **How to pay:** type your bank details here once. They're saved in your data folder and printed on every invoice. Check them carefully the first time.
- **When you're paid:** import your Westpac file, then click **Record payment** and pick the deposit. An invoice only counts as income once it's paid.
- **Mistakes:** open the invoice and choose Change. Cancelled invoices stay in the list, so your numbering has no unexplained gaps.

Invoices don't charge GST and don't say "Tax invoice", because only a business registered for GST can use those words.

## Receipts

There are three ways to add one. Each time the app copies the file into your data folder and leaves the original alone.

- **Drag it in:** open Receipts and drag photos or PDFs on to the page from File Explorer. You can drop several at once. For each one, click the cost it belongs to.
- **Drop it on the cost:** in Transactions, drag a receipt straight on to its line.
- **From your iPhone:** open Receipts and choose the OneDrive folder your iPhone photos arrive in. Click a photo, then the cost it belongs to.

Edge can't show iPhone HEIC photos, though they still attach and back up. For new photos, on the iPhone go to Settings, Camera, Formats, and choose Most Compatible.

## Backing up

1. Plug in the external drive and open Backup.
2. The first time, choose a password. **It can't be reset. Without it the backup can't be opened by anyone.** Write it down and keep it away from the drive.
3. Click "Back up now". The first time, choose a folder on the drive.
4. Wait for the message saying it was backed up and checked, then unplug the drive.

**Using LastPass:** with the LastPass extension in Edge, save the backup password for the address https://jaspertwigg.github.io/JT-Finances/ with the username `JT Finances backup`. LastPass can then offer it when you back up or restore. If Edge also offers to save the password, you can say no. Keep the written copy too.

Each backup is one dated file ending in `.jtfbackup`, with all your figures, receipts and invoices. The app reminds you after a week. It can only remind you while it's open.

Old backups are never deleted automatically. Keep records for at least five years.

## Restoring

- **Same laptop:** open Backup, then Restore. Your current figures are kept in the `history` folder.
- **New laptop:** open the link in Edge, choose "Restore from a backup", pick the file, type its password and choose an empty folder.

## App password

This is optional. To turn it on, open Settings, find Password and click "Turn on a password". From then on the app asks for it each time it opens, and the figures and receipts in your data folder are locked with it.

**If you forget it, nobody can open your data. It can't be reset.** The only other way back is a backup, which opens with its own backup password. So make a backup first, save the password in LastPass and keep a written copy too. In LastPass, use the username `JT Finances app`, so it isn't confused with `JT Finances backup`.

- If a password you're sure of is refused, tick **Show password**. LastPass may have filled in your backup password instead.
- Click **Lock** at the bottom of the menu when you step away. The app doesn't lock itself while it's open.
- You can change the password or turn it off in the same place.
- Backups you already made still work, with their own password.
- Spreadsheets, PDFs and copies you save out of the app are not locked. Neither are your original photos in OneDrive or your downloaded statements.
- If locking the files is interrupted, nothing is lost. The app finishes the job next time you open it.

## Year end

Open "For my accountant" and pick the financial year. You can print the summary or save it as a PDF, and download two spreadsheets: the summary and every transaction.

## Things to know

- Files in your data folder are only locked if you turn on the app password. Either way, use a Windows sign-in password, and turn on device encryption if your laptop has it.
- The app keeps one automatic copy a day of your figures for 30 days of use, in `history`. This is not a backup, because it's on the same laptop.
- Long numbers that look like bank account, card or tax file numbers are hidden before anything is saved. The one exception is the bank details you enter for your invoices. Turn on the app password to lock them. Your original downloaded statements still contain them, so delete those from Downloads when you're done.
- Open the app in one window at a time. Don't edit the files in the data folder yourself.
- The app doesn't handle GST on sales. If you register for GST it needs updating first.

## For whoever works on the code

Plain HTML, CSS and JavaScript in `app/`, with no build step and no dependencies.

- `js/core.js`: money (whole cents), dates, CSV, masking. `js/ledger.js`: data format and every calculation. `js/importers.js`: Westpac and Stripe.
- `js/storage.js`: the data folder. `js/lock.js`: the app password and locked file format, described at the top of the file. `js/backup.js`: the encrypted backup format, described at the top of the file.
- `js/views/`: one file per screen.
- Run the tests with `node --test` (Node 22 or later).
- **Every release:** change `VERSION` in `app/sw.js`, and add any new file to its list. Pushing to `main` runs the tests and deploys.
- `js/invoices.js`: invoice numbering, checks and payments. `js/invoice-layout.js`: how an invoice looks. `js/pdf.js`: writes the PDF file. `js/pdf-read.js` and `js/invoice-read.js`: read an earlier invoice's PDF.
