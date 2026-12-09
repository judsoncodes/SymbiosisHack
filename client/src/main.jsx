import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

const apiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '');

function App() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!apiUrl) return;
    const controller = new AbortController();

    async function loadHealth() {
      try {
        const response = await fetch(`${apiUrl}/health`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Health check failed (HTTP ${response.status}).`);
        setHealth(await response.json());
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message);
      }
    }

    loadHealth();
    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>SymbiosisHack</h1>
      <p role="status">
        {!apiUrl ? 'Set VITE_API_URL to connect to the API.'
          : error ? error
          : health ? `API environment: ${health.environment ?? 'unset'}`
          : 'Checking API health…'}
      </p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
