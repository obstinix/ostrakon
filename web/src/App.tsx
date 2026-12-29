import { BrowserRouter, Link, Route, Routes, useLocation } from "react-router";
import { lazy, Suspense, useEffect } from "react";
import { RuntimeProvider, type Runtime } from "./chain/runtime";
import { WalletProvider } from "./chain/wallet";
import { Footer } from "./components/Footer";
import { Header, useMenu } from "./components/Header";
import { HealthNotice } from "./components/HealthNotice";
import { basename } from "./lib/site";
import { LedgerPage } from "./routes/Ledger";

// The ledger is the landing page; every other screen loads on first visit.
const AuditPage = lazy(() => import("./routes/Audit").then((m) => ({ default: m.AuditPage })));
const CreatePage = lazy(() => import("./routes/Create").then((m) => ({ default: m.CreatePage })));
const ElectionPage = lazy(() => import("./routes/Election").then((m) => ({ default: m.ElectionPage })));
const HowPage = lazy(() => import("./routes/How").then((m) => ({ default: m.HowPage })));
const ManagePage = lazy(() => import("./routes/Manage").then((m) => ({ default: m.ManagePage })));

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (target) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

function Shell() {
  const menu = useMenu();
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Header menu={menu} />
      <HealthNotice />
      <main id="main" tabIndex={-1} inert={menu.open}>
        <Suspense fallback={<section className="page"><p className="muted">Loading…</p></section>}>
        <Routes>
          <Route path="/" element={<LedgerPage />} />
          <Route path="/e/:id" element={<ElectionPage />} />
          <Route path="/e/:id/manage" element={<ManagePage />} />
          <Route path="/new" element={<CreatePage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/how" element={<HowPage />} />
          <Route
            path="*"
            element={
              <section className="page">
                <h1>Not found</h1>
                <p>
                  There's nothing at this address. <Link to="/">Back to the elections</Link>.
                </p>
              </section>
            }
          />
        </Routes>
        </Suspense>
      </main>
      <Footer inert={menu.open} />
    </>
  );
}

export function App({ runtime }: { runtime: Runtime }) {
  return (
    <RuntimeProvider runtime={runtime}>
      <WalletProvider>
        <BrowserRouter basename={basename}>
          <ScrollToTop />
          <Shell />
        </BrowserRouter>
      </WalletProvider>
    </RuntimeProvider>
  );
}
