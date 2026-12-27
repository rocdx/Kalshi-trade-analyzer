# Habit analysis backend

Sends aggregate trading facts from the browser to Gemini and checks the answer.

    cd backend
    python3 -m venv .venv
    .venv/bin/pip install -r requirements.txt
    cp .env.example .env      # then paste your GEMINI_API_KEY

Run it from `kalshi-trade-analyzer/` with `npm run api`, alongside `npm run dev`.

Tests: `.venv/bin/python -m unittest`
