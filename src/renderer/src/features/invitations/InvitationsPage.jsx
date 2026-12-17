import { useEffect, useState } from "react";
import { Link, Navigate, useOutletContext } from "react-router-dom";
import {
  FiCalendar, FiCheck, FiCheckCircle, FiChevronDown, FiChevronLeft, FiChevronRight,
  FiInbox, FiLock, FiRefreshCw, FiSearch, FiX,
} from "react-icons/fi";
import { useAuthStore } from "@features/auth/store/authStore";
import { privateBetaAccess } from "../private-beta/privateBeta.mjs";
import { privateBetaApi } from "../private-beta/usePrivateBeta";
import { acceptError, expired, filterInvitations } from "./invitations.mjs";
import styles from "./InvitationsPage.module.css";

const PAGE_SIZE = 10;
const dates = new Intl.DateTimeFormat("en-GB");
const date = (value) => Number.isFinite(Date.parse(value)) ? dates.format(Date.parse(value)) : "—";
const period = (item) => date(item.startsAt) + " – " + date(item.expiresAt);
const title = (item) => item.product.name || "Untitled tool";

function ToolIcon({ item }) {
  const initials = title(item).trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("");
  return <span className={styles.icon} aria-hidden="true">{initials.toUpperCase()}</span>;
}

function Details({ item, busy, loading, onAccept, now }) {
  const { sender } = item;
  const ended = expired(item, now);
  return (
    <article className={styles.details} aria-label="Invitation details">
      <header className={styles.summary}>
        <ToolIcon item={item} />
        <div>
          <h2>{title(item)}</h2>
          <span className={styles.release}><FiLock /> Private Release</span>
        </div>
      </header>
      <dl className={styles.fields}>
        <dt>From</dt>
        <dd>{sender.displayName || sender.username}
          {sender.displayName && sender.displayName !== sender.username && <small>@{sender.username}</small>}
        </dd>
        <dt>Version</dt><dd>—</dd>
        <dt>Entitlement period</dt><dd>{period(item)}</dd>
        <dt>Description</dt><dd className={styles.muted}>No description provided.</dd>
      </dl>
      <footer className={styles.footer}>
        <p className={styles.muted}>{ended ? "This invitation has expired." : "Reject is not available yet."}</p>
        <div className={styles.actions}>
          <button disabled><FiX /> Reject</button>
          <button className={styles.accept} disabled={busy || loading || ended} onClick={() => onAccept(item)}>
            <FiCheck /> {busy ? "Accepting…" : "Accept"}
          </button>
        </div>
      </footer>
    </article>
  );
}

function Inbox({ invitations }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [now, setNow] = useState(Date.now);
  const { data, error, loading, refresh } = invitations;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const matches = filterInvitations(data?.items ?? [], query, status, now);
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const items = matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const active = items.find((item) => item.id === selected) ?? items[0];

  function resetSelection(nextPage = 1) {
    setPage(nextPage);
    setSelected(null);
  }

  async function accept(item) {
    if (busy || loading) return;
    setBusy(true);
    setNotice(null);
    try {
      const grant = await privateBetaApi.accept(item.id);
      const future = Date.parse(grant.startsAt) > Date.now();
      setNotice({ success: true, text: title(item) + " accepted." +
        (future ? " Access starts on " + date(grant.startsAt) + "." : "") });
      setSelected(null);
      invitations.remove(item.id);
    } catch (err) {
      setNotice({ text: acceptError(err) });
      const code = err.response?.data?.message;
      if (["Error.InvitationNotFound", "Error.InvitationCancelled", "Error.InvitationAlreadyAccepted"].includes(code)) {
        invitations.remove(item.id);
      }
      if (code === "Error.InvitationExpired") setNow(Date.now());
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>Invitations</h1>
        <button type="button" title="Refresh invitations" onClick={() => { setNotice(null); refresh(); }} disabled={busy || loading}>
          <FiRefreshCw /> {loading ? "Refreshing…" : "Refresh"}
        </button>
      </header>
      {notice && (
        <div className={styles.notice} role={notice.success ? "status" : "alert"}>
          {notice.success && <FiCheckCircle />}
          <span>{notice.text}</span>
          {notice.success && <Link to="/private-library">Open Private Library</Link>}
          <button aria-label="Dismiss" onClick={() => setNotice(null)}><FiX /></button>
        </div>
      )}
      <div className={styles.content}>
        <div className={styles.master}>
          <div className={styles.toolbar}>
            <label className={styles.search}>
              <FiSearch />
              <input type="search" aria-label="Search by tool or publisher" placeholder="Search by tool or publisher…"
                value={query} disabled={busy} onChange={(event) => { setQuery(event.target.value); resetSelection(); }} />
            </label>
            <label className={styles.filter}>
              <select aria-label="Invitation status" value={status} disabled={busy}
                onChange={(event) => { setStatus(event.target.value); resetSelection(); }}>
                <option value="all">All Invitations</option>
                <option value="pending">Pending</option>
                <option value="expired">Expired</option>
              </select>
              <FiChevronDown />
            </label>
          </div>
          <div className={styles.list} key={JSON.stringify([query, status, current])} aria-label="Invitations" role="group">
            {items.map((item) => (
              <button className={styles.card} key={item.id} aria-pressed={item.id === active.id}
                disabled={busy} onClick={() => { setSelected(item.id); setNotice(null); }}>
                <ToolIcon item={item} />
                <span className={styles.info}>
                  <strong>{title(item)}</strong>
                  <span>From {item.sender.displayName || item.sender.username}</span>
                  <span><FiCalendar /> {period(item)}</span>
                </span>
                {expired(item, now)
                  ? <span className={styles.expired}>Expired</span>
                  : <span className={styles.pending}>Pending</span>}
              </button>
            ))}
            {!items.length && <div className={styles.empty} role={error ? "alert" : "status"}>
              <FiInbox size={30} />
              {loading ? "Loading invitations…" : error
                ? error.response?.status === 403 ? "Your account cannot view invitations." : "Could not load invitations. Try refreshing."
                : data?.items.length ? "No matching invitations." : "No pending invitations."}
            </div>}
          </div>
          {pages > 1 && <nav className={styles.pager} aria-label="Invitation pages">
            <button aria-label="Previous page" disabled={busy || current === 1} onClick={() => resetSelection(current - 1)}><FiChevronLeft /></button>
            <span>{current} / {pages}</span>
            <button aria-label="Next page" disabled={busy || current === pages} onClick={() => resetSelection(current + 1)}><FiChevronRight /></button>
          </nav>}
        </div>
        {active ? <Details item={active} busy={busy} loading={loading} now={now} onAccept={accept} />
          : <div className={styles.empty}><FiInbox size={36} />Invitation details</div>}
      </div>
    </section>
  );
}

export function Component() {
  const user = useAuthStore((state) => state.user);
  const { invitations } = useOutletContext();
  if (!user) return null;
  if (!privateBetaAccess(user).invitations) return <Navigate to="/" replace />;
  return <Inbox key={user.id} invitations={invitations} />;
}
