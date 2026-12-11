const apiBase = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '') || '/api';

export async function modelBRequest(endpoint, { body, signal } = {}) {
  const response = await fetch(apiBase + '/model-b' + endpoint, {
    signal,
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(typeof result?.detail === 'string' ? result.detail : 'Model B replay service unavailable.');
  }
  return result;
}
