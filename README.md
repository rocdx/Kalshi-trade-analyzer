# Kalshi Mirror

Upload your Kalshi transaction history and see how you actually bet: what fees cost you, whether your stakes change after a loss, and which habits you may not have noticed.

It's a mirror, not a tipster. It doesn't predict winners or suggest bets.

![Upload screen with a chart of net profit and loss by day](docs/overview.png)

## What it shows

- **Net P&L by day:** profit and loss on the days your bets closed.
- **Fee drag:** your result before and after fees, and the share fees took.
- **Category breakdown:** where your bets go, with win rate, ROI and a flag on small samples.
- **Stake after a win vs. after a loss:** whether your typical stake shifts with your last result.
- **Stake over time:** a 48-hour rolling average with every losing order marked. Scroll to zoom.
- **Habits you might not notice (optional):** Google's Gemini reads your summary statistics together and explains up to five patterns.
- **Bet table:** every trade in your file.

![Habit analysis card showing a habit, the statistics behind it, and another possible explanation](docs/habits.png)

## Getting started

You need [Node.js](https://nodejs.org) 20.19+ or 22.12+.

```bash
git clone https://github.com/rocdx/Kalshi-App.git
cd Kalshi-App/kalshi-mirror
npm install
npm run dev
```

Open http://localhost:5173 and drop in your CSV. To get it from Kalshi on the web, sign in, open the menu in the top right, choose **Documents**, and download **Transactions**.

### Turn on the habit analysis

This part also needs Python 3.11+ and a [Gemini API key](https://aistudio.google.com/apikey). Everything else works without it.

From the repo root:

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
```

Paste your key into `backend/.env`, then start the backend in a second terminal:

```bash
cd kalshi-mirror
npm run api
```

Click **Find my habits** in the app. It can take a minute or two when Gemini is busy.

These commands are for macOS and Linux. On Windows, the virtual environment's programs are in `.venv\Scripts` instead of `.venv/bin`, including in the `api` script in `package.json`.

## Your data

Your CSV is read in the browser and is never uploaded.

If you click **Find my habits**, summary statistics are sent to Google, including your profit and loss. Individual trades are not. On Gemini's free tier, Google may use what you send to improve its products, and human reviewers may read it. See the [Gemini API terms](https://ai.google.dev/gemini-api/terms).

## How the habit analysis stays honest

1. The browser calculates every statistic. Gemini only interprets them.
2. Order-based statistics with fewer than 20 orders behind them are never sent.
3. Each habit must cite the statistics it relies on, which are shown beneath it with their sample sizes.
4. The backend drops any habit that quotes a number not found in the statistics it cites.
5. Each habit comes with an innocent explanation, including plain chance.

The number check can't catch a bad interpretation, so treat the written explanations as prompts for reflection, not proof.

Kalshi can split one order into several rows. The stake charts and habit analysis group those rows back into orders, so one losing order isn't counted as a losing streak. The category breakdown and bet table still count rows.

## Project layout

```
kalshi-mirror/        React + Vite app
  src/lib/            calculations
  src/components/     charts and cards
backend/              FastAPI service that calls Gemini
```

## Checks

```bash
cd kalshi-mirror && npm run lint && npm run build
cd backend && .venv/bin/python -m unittest
```

Run each line from the repo root.

## Not built yet

- Results by entry price, including the win rate your prices require against the one you have
- An overtrading view
- Comparing your entry price with the market's closing price

## If betting stops being fun

In the US, call 1-800-GAMBLER. It's free and confidential.

This project is not affiliated with Kalshi or Google, and nothing here is financial advice.
