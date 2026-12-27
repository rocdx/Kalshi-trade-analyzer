import { useMemo, useState } from 'react'
import { computeHabitFacts } from '../lib/habitFacts'

const styles = {
  card: {
    marginTop: 24,
    padding: '20px 24px',
    border: '1px solid #e5e4e7',
    borderRadius: 8,
    background: '#f4f3ec',
  },
  title: { margin: 0, fontSize: 18, fontWeight: 600, color: '#08060d' },
  text: { margin: '8px 0 0', fontSize: 14, lineHeight: 1.6, color: '#08060d' },
  muted: { margin: '8px 0 0', fontSize: 13, lineHeight: 1.6, color: '#6b6375' },
  button: {
    marginTop: 16,
    padding: '10px 16px',
    border: 'none',
    borderRadius: 6,
    background: '#08060d',
    color: '#fff',
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  },
  busy: { opacity: 0.6, cursor: 'default' },
  finding: { marginTop: 20, paddingTop: 16, borderTop: '1px solid #e5e4e7' },
  headline: { margin: 0, fontSize: 16, fontWeight: 600, color: '#08060d' },
  evidence: {
    margin: '10px 0 0',
    paddingLeft: 18,
    fontSize: 13,
    lineHeight: 1.7,
    color: '#6b6375',
  },
  value: { color: '#08060d', fontWeight: 600 },
  error: { margin: '12px 0 0', fontSize: 14, color: '#c0392b' },
}

async function fetchHabits(facts) {
  const response = await fetch('/api/habits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ facts }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.detail === 'string'
        ? body.detail
        : "Couldn't reach the analysis server. Start it with: npm run api"
    )
  }
  return body
}

function Finding({ finding, factsById }) {
  return (
    <div style={styles.finding}>
      <h3 style={styles.headline}>{finding.headline}</h3>
      <p style={styles.text}>{finding.explanation}</p>
      <ul style={styles.evidence}>
        {[...new Set(finding.evidence_ids)].map((id) => {
          const fact = factsById.get(id)
          return (
            <li key={id}>
              {fact.label}: <span style={styles.value}>{fact.value}</span> (n={fact.n})
            </li>
          )
        })}
      </ul>
      <p style={styles.muted}>
        <strong>Could also be:</strong> {finding.alternative}
      </p>
    </div>
  )
}

// Mounted with a key per upload, so results never outlive the data they describe.
export default function HabitsCard({ bets }) {
  const { facts, orderCount } = useMemo(() => computeHabitFacts(bets), [bets])
  const factsById = useMemo(() => new Map(facts.map((f) => [f.id, f])), [facts])
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function analyze() {
    setLoading(true)
    setError('')
    try {
      setResult(await fetchHabits(facts))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={styles.card}>
      <h2 style={styles.title}>Habits you might not notice</h2>

      {facts.length === 0 ? (
        <p style={styles.muted}>
          Not enough orders here to tell a habit from chance.
        </p>
      ) : (
        <>
          <p style={styles.muted}>
            Looks for patterns across {bets.length} trades ({orderCount} separate
            orders, since Kalshi splits an order into several rows). Clicking sends
            summary statistics, including your profit and loss, to Google's Gemini.
            Your individual trades stay in this browser.
          </p>
          <button
            type="button"
            style={{ ...styles.button, ...(loading ? styles.busy : {}) }}
            onClick={analyze}
            disabled={loading}
          >
            {loading ? 'Reading your history… this can take a minute or two' : result ? 'Run again' : 'Find my habits'}
          </button>
        </>
      )}

      {error && <p role="alert" style={styles.error}>{error}</p>}

      {result && (
        <div aria-live="polite">
          {result.summary && (
            <p style={{ ...styles.text, marginTop: 16 }}>{result.summary}</p>
          )}
          {result.findings.map((finding) => (
            <Finding key={finding.headline} finding={finding} factsById={factsById} />
          ))}
          {result.findings.length === 0 && (
            <p style={styles.text}>No habit stood out clearly enough to report.</p>
          )}
          <p style={{ ...styles.muted, ...styles.finding }}>
            {result.dropped > 0 &&
              `${result.dropped} AI finding(s) were removed because their numbers or sources didn't match your data. `}
            The figures are calculated from your file. The interpretation is
            AI-written and can be wrong. If betting ever feels hard to control,
            1-800-GAMBLER is free and confidential.
          </p>
        </div>
      )}
    </div>
  )
}
