/** A screen could not be read. What was already on it stays; it is never shown as if there were nothing. */
export default function LoadProblem({ what, onRetry }: { /** "your notes" */ what: string; onRetry: () => unknown }) {
  return (
    <div className="banner" role="status" data-testid="load-problem">
      <span>Could not load {what}</span>
      <button className="btn small secondary" onClick={() => void onRetry()}>Try Again</button>
    </div>
  );
}
