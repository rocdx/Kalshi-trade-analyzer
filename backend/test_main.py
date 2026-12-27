"""Run with: .venv/bin/python -m unittest"""

import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

from main import app

FACTS = [
    {"id": "a", "label": "Win rate at 80-100c", "value": "61.4%", "n": 120},
    {"id": "b", "label": "Total fees", "value": "$1,234.50", "n": 503},
]


def finding(explanation, ids):
    return {
        "headline": "h",
        "explanation": explanation,
        "alternative": "chance",
        "evidence_ids": ids,
    }


def gemini(findings, status=200):
    text = json.dumps({"summary": "s", "findings": findings})
    body = {
        "steps": [
            {"type": "thought", "signature": "x"},
            {"type": "model_output", "content": [{"type": "text", "text": text}]},
        ]
    }
    return httpx.Response(status, json=body)


class HabitsTest(unittest.TestCase):
    def post(self, reply):
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "k"}),
            patch("main.httpx.AsyncClient.post", AsyncMock(return_value=reply)),
        ):
            return TestClient(app).post("/api/habits", json={"facts": FACTS})

    def test_keeps_supported_numbers_including_rounding(self):
        r = self.post(gemini([finding("61% over 120 orders, $1,234.50 fees", ["a", "b"])]))
        self.assertEqual((len(r.json()["findings"]), r.json()["dropped"]), (1, 0))

    def test_drops_invented_numbers_and_unknown_or_uncited_facts(self):
        r = self.post(
            gemini([
                finding("You win 75% here", ["a"]),
                finding("no numbers", ["missing"]),
                finding("Fees were $1,234.50", ["a"]),
            ])
        )
        self.assertEqual((len(r.json()["findings"]), r.json()["dropped"]), (0, 3))

    def test_upstream_errors_and_bad_output_are_readable(self):
        error = httpx.Response(400, json=[{"error": {"message": "API key not valid."}}])
        self.assertIn("API key not valid.", self.post(error).json()["detail"])
        self.assertEqual(self.post(httpx.Response(200, json={"steps": []})).status_code, 502)


if __name__ == "__main__":
    unittest.main()
