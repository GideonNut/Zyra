export function MerchantStart() {
  return (
    <div className="work merchant-start" role="status" aria-label="Loading Zyra">
      <div aria-hidden="true">
        <span className="work-logo" />
        <div className="merchant-progress" />
      </div>
    </div>
  );
}

export function PendingRows({ label, count = 4 }: { label: string; count?: number }) {
  return (
    <div role="status" aria-label={label} className="merchant-pending">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden="true" className="pending-row">
          <div><span /><span /></div>
          <span />
        </div>
      ))}
    </div>
  );
}

export function PendingReport({ daily = false }: { daily?: boolean }) {
  return (
    <div role="status" aria-label={daily ? "Loading daily sales" : "Loading analytics"}
      className="merchant-pending pending-report">
      <div aria-hidden="true" className={daily ? "work-metrics daily-totals" : "insight-cards"}>
        {[0, 1, 2].map(i => (
          <article key={i} className="work-card"><span /><span /></article>
        ))}
      </div>
      <div aria-hidden="true" className="work-card pending-panel">
        <span />
        <div />
      </div>
    </div>
  );
}
