import { type ReactNode, useEffect, useState } from "react";
import { buildInfo, environmentLabel } from "./build";

const build = buildInfo();
const envLabel = environmentLabel(build.environment);
const buildTitle = `Release ${build.release ?? "unstamped"}, commit ${build.revision?.slice(0, 7) ?? "unknown"}`;

/** Top bar and page frame shared by every screen. */
export function Shell({ right, children }: { right?: ReactNode; children: ReactNode }) {
  const destination = () => location.hash.startsWith("#/staff") ? "#/staff/overview" : "#/";
  const [home, setHome] = useState(destination);
  useEffect(() => {
    const onChange = () => setHome(destination());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return (
    <>
      <header className="topbar">
        <a className="brand" href={home} aria-label="ITSSB home">
          <i className="brand-mark" aria-hidden />
          ITSSB
          {envLabel ? (
            <span className="badge env-badge" title={buildTitle}>
              {envLabel}
            </span>
          ) : null}
        </a>
        <div className="row">{right}</div>
      </header>
      <main className="shell">{children}</main>
    </>
  );
}
