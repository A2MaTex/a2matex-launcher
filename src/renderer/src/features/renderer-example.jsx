// Example React component. Adapt styles/imports to your existing renderer.
import { useEffect, useState } from 'react';

export default function RuntimeDemo() {
  const [workflowId, setWorkflowId] = useState('login-flow');
  const [deviceId, setDeviceId] = useState('emulator-5554');
  const [username, setUsername] = useState('demo_user');
  const [status, setStatus] = useState('Idle');
  const [events, setEvents] = useState([]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsubscribe = window.a2matexRuntime.onEvent((event) => {
      setEvents((current) => [...current, event]);
      if (event.type === 'started') setStatus('Running');
      if (event.type === 'progress') setStatus(`${event.step}/${event.totalSteps}: ${event.message}`);
      if (event.type === 'completed') setStatus('Completed');
      if (event.type === 'error') setStatus(`Error: ${event.message}`);
    });
    return unsubscribe;
  }, []);

  async function handleRun() {
    setBusy(true);
    setEvents([]);
    setResult(null);
    setStatus('Starting runtime...');
    try {
      const response = await window.a2matexRuntime.run({
        workflowId,
        deviceId,
        inputs: { username, retryLimit: 3, timeoutMs: 5000 },
      });
      setResult(response);
      setStatus('Completed successfully');
    } catch (error) {
      setStatus(`Failed: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ padding: 24, maxWidth: 760, margin: '0 auto', fontFamily: 'sans-serif', overflow: "scroll" }}>
      <h1>Go Runtime Demo</h1>
      <p>Test dữ liệu từ React Launcher xuống Go Runtime và nhận kết quả.</p>
      <label>Workflow ID<br />
        <input value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} />
      </label><br /><br />
      <label>Device ID<br />
        <input value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
      </label><br /><br />
      <label>Username input<br />
        <input value={username} onChange={(e) => setUsername(e.target.value)} />
      </label><br /><br />
      <button onClick={handleRun} disabled={busy}>
        {busy ? 'Running...' : 'Run Workflow'}
      </button>
      <h2>Status</h2>
      <p>{status}</p>
      <h2>Runtime events</h2>
      <pre style={{ whiteSpace: 'pre-wrap', background: '#111827', color: '#e5e7eb', padding: 12, borderRadius: 8 }}>
        {JSON.stringify(events, null, 2)}
      </pre>
      <h2>Final result</h2>
      <pre style={{ whiteSpace: 'pre-wrap', background: '#f3f4f6', padding: 12, borderRadius: 8 }}>
        {result ? JSON.stringify(result, null, 2) : 'No result yet'}
      </pre>
    </main>
  );
}
