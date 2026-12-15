# Sprite Finance Tracker

A private Windows desktop app that pulls your whole financial picture into one place: Santander, two NatWest accounts, Monzo (with pots), your loan, Trading 212 and Crypto.com. It follows the look and the GitHub update flow of TinySprite Overlay Studio.

**All data stays on your PC** (`%APPDATA%\sprite-finance-tracker\data`). The app has no server and no analytics. API keys are encrypted with Windows (DPAPI) and kept outside the data file.

## What it tracks
- **Overview**: money in, spent, saved, loan repayments and what is left over; where each pound of income went; 12-month history; cumulative spend vs last period with a projected month-end; category breakdown; insights in plain English; top merchants, biggest payments, weekday pattern; net worth over time.
- **Accounts**: balances, in/out per account, interest estimates, Monzo pots nested under their account.
- **Transactions**: search, filter, bulk edit, auto-categorisation with rules you can teach, notes.
- **Budgets**: per-category limits with pace and projected overspend; one-click suggestions from your history.
- **Savings**: pots and savings accounts, savings rate, goals with "save £X/month" targets.
- **Loan**: balance, APR, payoff date, interest still to pay, overpayment what-ifs.
- **Trading 212 / Crypto.com**: holdings, average cost, P/L (realised and unrealised), dividends, allocation.
- **Subscriptions & bills**: recurring payments detected automatically, with monthly/annual cost and next due date. Mark a subscription cancelled or add one by hand.
- **Regular income**: salary, benefits and other recurring money in, detected automatically and shown next to budgets.
- **Summary**: plain-English earned/spent/left-over for today, the week, month and year, dividends, unrealised crypto and stock profit, whether you typically have money left each month, and a check that planned future costs (for example site fees starting later) will be covered.
- **Live prices**: crypto prices refresh every 10 minutes; Trading 212 positions refresh the same way once you add a read-only API key in Settings. Daily value snapshots build the history charts.
- **PDF statements**: NatWest PDF statements and card statements are read directly, with the account detected automatically.
- **Reports**: month-by-month table, category-by-month matrix, CSV export, print.

Transfers between your own accounts (including Monzo pot moves and Trading 212 deposits) are paired automatically and are **not** counted as income or spending. Money moved into savings/pots/investments counts as **saved**; payments into the loan count as **loan repayments**.

## Getting your data in
| Source | How |
|---|---|
| Santander, NatWest | Download statements (CSV or PDF) from online banking, then *Import CSV* and pick the files. The account is recognised and remembered |
| NatWest PDFs | Current account and credit card PDFs are read by column position and checked against the running balance |
| Monzo | App → Account → Statements → CSV. Pot transfers create your pots automatically |
| Trading 212 | History → Export CSV. Optional: read-only API key (Settings → API) for live positions |
| Crypto.com | Transactions → Export CSV. Live GBP prices come from Crypto.com's public market data (no key) |

Re-importing a file is safe; duplicates are skipped. Banks' own running balances are used to set the account balance on first import.

UK banks don't offer individuals direct API access, so CSV import is the dependable route for Santander/NatWest/Monzo. Nothing in the app can move money or place trades.

## Development
```
npm install
npm start          # run the app
npm test           # unit tests (importers, analytics, store)
npm run build      # Windows installer into dist/
```

## Releasing an update
1. Bump `version` in `package.json` and `package-lock.json`.
2. Commit, tag `vX.Y.Z`, push the commit and the tag.
3. The *Build Windows release* workflow tests, builds, and publishes `Sprite-Finance-Tracker.exe`, its blockmap and `latest.yml`. Installed copies check hourly and offer **Download update → Restart and install**.

The repository must be one the installed app can read (a public repo works with no token). It contains no personal data: `.gitignore` excludes CSVs and `*.sft.json`.
