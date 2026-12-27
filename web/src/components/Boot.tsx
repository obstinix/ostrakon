/** Shown when there is no usable deployment.json: explains why instead of a blank page. */
export function Boot({ reason }: { reason: "missing" | "invalid" }) {
  if (import.meta.env.DEV) {
    return (
      <main className="boot" id="main">
        <p className="eyebrow">Ostrakon</p>
        <h1>No contract to read yet</h1>
        <p>
          <code>web/public/deployment.json</code>, which says where the contract lives,{" "}
          {reason === "missing" ? "doesn't exist yet" : "isn't in the expected shape"}. This command starts a local
          chain, deploys the contract and writes it:
        </p>
        <pre className="cmd">npm run dev</pre>
        <p className="muted">Then reload this page.</p>
      </main>
    );
  }
  return (
    <main className="boot" id="main">
      <p className="eyebrow">Ostrakon</p>
      <h1>No contract to read</h1>
      <p>
        This site couldn't load the file that says where its contract is. No election data is lost: it is stored on the
        blockchain, not here.
      </p>
      <button type="button" className="btn btn-solid" onClick={() => window.location.reload()}>
        Try again
      </button>
      <p className="muted">
        If it keeps happening, please{" "}
        <a href="https://github.com/obstinix/ostrakon/issues" rel="noopener noreferrer">
          report it on GitHub
        </a>
        .
      </p>
    </main>
  );
}
