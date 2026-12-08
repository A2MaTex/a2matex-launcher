import styles from "../../styles/HomePage.module.css";

const messageTime = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
});

export default function ProductRunMessages({ deviceExecutionId, messages = [], historyGap, messagesTruncated }) {
  const visibleMessages = messages.filter(message => message.deviceExecutionId === deviceExecutionId).reverse();

  return (
    <section className={styles.runMessages} aria-label="Workflow messages">
      <h4>Workflow messages</h4>
      {historyGap && <p className={styles.runNotice} role="status">Some earlier messages are unavailable.</p>}
      {!historyGap && messagesTruncated && <p className={styles.runNotice}>Showing the latest 100 messages for this run.</p>}
      {visibleMessages.length === 0 ? (
        <p className={styles.runNotice}>No messages for this device yet.</p>
      ) : (
        <ol className={styles.runMessageList} aria-label="Workflow messages, newest first">
          {visibleMessages.map(({ cursor, occurredAt, outcome, message }) => (
            <li key={cursor}>
              <div className={styles.runMessageMeta}>
                <span className={styles.runMessageOutcome} data-outcome={outcome}>{outcome === "SUCCESS" ? "Success" : "Failure"}</span>
                <time dateTime={occurredAt}>{messageTime.format(new Date(occurredAt))}</time>
              </div>
              <p className={styles.runMessageText}>{message}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
