// Cliente da API administrativa. O token JWT fica em cookie HttpOnly (inacessível ao JS);
// o navegador o envia automaticamente para /api/admin/*.

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export async function api(path, { method = 'GET', body, signal, silent401 = false } = {}) {
  const headers = { Accept: 'application/json', 'X-Aura-Admin': '1' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Sem conexão com o servidor. Verifique sua internet e tente novamente.');
  }

  let data = null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try { data = await res.json(); } catch { data = null; }
  }

  if (!res.ok) {
    const message = data?.error || (res.status === 413
      ? 'O conteúdo enviado é muito grande.'
      : 'Não foi possível concluir a operação. Tente novamente.');
    const error = new ApiError(res.status, message, data?.code);
    if (res.status === 401 && !silent401) onUnauthorized(error);
    throw error;
  }
  return data;
}

export const Api = {
  me: () => api('admin/me', { silent401: true }),
  login: (username, password) => api('admin/login', { method: 'POST', body: { username, password }, silent401: true }),
  logout: () => api('admin/logout', { method: 'POST', body: {}, silent401: true }),
  changePassword: (currentPassword, newPassword) => api('admin/password', { method: 'PUT', body: { currentPassword, newPassword } }),

  listProducts: () => api('admin/products'),
  createProduct: (data) => api('admin/products', { method: 'POST', body: data }),
  updateProduct: (id, data) => api(`admin/products/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
  deleteProduct: (id) => api(`admin/products/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getSettings: () => api('admin/settings'),
  saveSettings: (colors) => api('admin/settings', { method: 'PUT', body: { colors } }),
};
