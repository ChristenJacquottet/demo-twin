import { useEffect, useState } from "react";
import { runDeterministicSearch, TENANT_PROFILES } from "../data/mockData";
import type { SearchResponse, TenantName } from "../types";

interface SearchViewProps {
  tenant: TenantName;
}

const SAMPLE_QUERIES = [
  "CPA by platform, last 14 days",
  "ROAS by brand, last 14 days",
  "Brightline Solar CPA, last 14 days",
];

export function SearchView({ tenant }: SearchViewProps) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [showInterpretation, setShowInterpretation] = useState(false);

  const profile = TENANT_PROFILES[tenant];

  useEffect(() => {
    setResult((previous) =>
      previous ? runDeterministicSearch(previous.query, tenant) : null
    );
    setShowInterpretation(false);
  }, [tenant]);

  const executeQuery = (nextQuery: string) => {
    const trimmed = nextQuery.trim();
    const effectiveQuery = trimmed || "CPA by platform, last 14 days";
    if (!trimmed) {
      setQuery(effectiveQuery);
    }
    setResult(runDeterministicSearch(effectiveQuery, tenant));
    setShowInterpretation(false);
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    executeQuery(query);
  };

  return (
    <div className="view-stack">
      <section className="page-banner">
        <div>
          <p className="eyebrow">Natural Language Analytics · Governed Model</p>
          <h1 className="page-title">Natural Search</h1>
          <p className="page-description">
            Query governed campaign marts in plain English. Results are
            automatically filtered to <strong>{tenant}</strong>.
          </p>
        </div>
        <span className="pill pill-rls">Scope · {profile.tenantId}</span>
      </section>

      <section className="card search-card">
        <form className="search-form" onSubmit={handleSubmit}>
          <label htmlFor="search-app-input" className="field-label">
            Ask a data question
          </label>
          <div className="search-input-row">
            <input
              id="search-app-input"
              type="text"
              className="text-input search-input"
              data-ui="search-app-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. CPA by platform, last 14 days"
              autoComplete="off"
            />
            <button
              type="submit"
              className="btn btn-primary"
              data-ui="search-run"
            >
              Run search
            </button>
          </div>
        </form>

        <div className="chip-row" aria-label="Example searches">
          <span className="chip-row-label">Try:</span>
          {SAMPLE_QUERIES.map((sample) => (
            <button
              key={sample}
              type="button"
              className="suggestion-chip"
              data-ui="search-suggestion"
              onClick={() => {
                setQuery(sample);
                executeQuery(sample);
              }}
            >
              {sample}
            </button>
          ))}
        </div>
      </section>

      {result ? (
        result.noData ? (
          <section
            className="card no-data-card"
            role="status"
            data-ui="search-no-data"
          >
            <div className="no-data-badge">Row-Level Security Enforced</div>
            <h2 className="no-data-title">
              No accessible data for your current tenant scope
            </h2>
            <p className="no-data-body">
              Query <strong>&ldquo;{result.query}&rdquo;</strong> returned 0
              rows under workspace <strong>{tenant}</strong>. Applied filter:{" "}
              <code>{result.interpretation.rlsFilter}</code>.
            </p>
          </section>
        ) : (
          <section className="card results-card" data-ui="search-results">
            <div className="results-header">
              <div>
                <h2 className="section-title">
                  Results for &ldquo;{result.query}&rdquo;
                </h2>
                <p className="section-subtitle">{result.summary}</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-ui="search-interpretation-toggle"
                aria-expanded={showInterpretation}
                onClick={() => setShowInterpretation((prev) => !prev)}
              >
                How Acme read this
              </button>
            </div>

            {showInterpretation ? (
              <div
                className="interpretation-box"
                data-ui="search-interpretation"
              >
                <div className="interpretation-grid">
                  <div>
                    <span className="interp-label">Metrics</span>
                    <span className="interp-value">
                      {result.interpretation.metrics.join(", ")}
                    </span>
                  </div>
                  <div>
                    <span className="interp-label">Group By</span>
                    <span className="interp-value">
                      {result.interpretation.dimensions.join(", ")}
                    </span>
                  </div>
                  <div>
                    <span className="interp-label">Time Window</span>
                    <span className="interp-value">
                      {result.interpretation.timeRange}
                    </span>
                  </div>
                  <div>
                    <span className="interp-label">Governed Source</span>
                    <code className="interp-code">
                      {result.interpretation.sourceTable}
                    </code>
                  </div>
                </div>
                <div className="interp-rls-row">
                  <span className="interp-label">Injected RLS Predicate:</span>
                  <code className="interp-code">
                    {result.interpretation.rlsFilter}
                  </code>
                </div>
              </div>
            ) : null}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Platform</th>
                    <th>Brand</th>
                    <th className="num">Spend</th>
                    <th className="num">Conversions</th>
                    <th className="num">CPA</th>
                    <th className="num">Target CPA</th>
                    <th className="num">vs Target</th>
                    <th className="num">ROAS</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row) => (
                    <tr key={`${row.brand}-${row.platform}`}>
                      <td className="font-semibold">{row.platform}</td>
                      <td>{row.brand}</td>
                      <td className="num">{row.spend}</td>
                      <td className="num">{row.conversions.toLocaleString()}</td>
                      <td className="num font-semibold">{row.cpa}</td>
                      <td className="num">{row.targetCpa}</td>
                      <td className="num">
                        <span className={`status-badge status-${row.status}`}>
                          {row.vsTarget}
                        </span>
                      </td>
                      <td className="num">{row.roas}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )
      ) : (
        <section className="card empty-state-card">
          <h2 className="empty-state-title">Ready for your question</h2>
          <p className="empty-state-text">
            Enter a natural-language metric query above (for example,{" "}
            <code>CPA by platform, last 14 days</code>) and press{" "}
            <strong>Enter</strong> or click <strong>Run search</strong>.
          </p>
        </section>
      )}
    </div>
  );
}
