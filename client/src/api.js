// Tiny fetch wrapper. All paths are relative ('/api/...') — the Vite dev
// proxy forwards them to the local Express server, so no URLs are hardcoded.

async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) {
    const err = new Error(data?.warning || data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.warning = data?.warning; // 409 = "confirm to proceed" from the server
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body),
  put: (url, body) => request('PUT', url, body),
  del: (url) => request('DELETE', url),
};
