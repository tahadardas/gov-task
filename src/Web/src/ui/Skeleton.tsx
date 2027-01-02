export function Skeleton({ width = "100%", height = 12 }: { width?: number | string; height?: number }) {
  return <span className="skeleton" style={{ width, height }} aria-hidden="true" />;
}

export function SkeletonRows({ rows = 5, columns = 5, label = "جارٍ تحميل البيانات" }: { rows?: number; columns?: number; label?: string }) {
  return <div className="card card-flush" role="status" aria-label={label}>
    <span className="sr-only">{label}…</span>
    <table className="table"><tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}>{Array.from({ length: columns }, (_, column) => <td key={column}><Skeleton width={column === 1 ? "80%" : "60%"} /></td>)}</tr>)}</tbody></table>
  </div>;
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return <div className="stat-grid" role="status" aria-label="جارٍ تحميل المؤشرات">
    {Array.from({ length: count }, (_, index) => <div key={index} className="skeleton-card"><Skeleton width={44} height={44} /><Skeleton width="40%" height={22} /><Skeleton width="70%" /></div>)}
  </div>;
}
