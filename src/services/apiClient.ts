/**
 * apiClient.ts — Llamadas al backend con el ID token de Firebase.
 * El servidor verifica el token (server/auth.ts) y saca de ahí el uid real de la usuaria.
 */
import { auth } from '../firebase';

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

async function obtenerToken(forzarRenovacion = false): Promise<string> {
  const usuario = auth.currentUser;
  if (!usuario) throw new Error('Debes iniciar sesión para continuar.');
  // Firebase genera el JWT y lo renueva solo cuando está por vencer.
  return usuario.getIdToken(forzarRenovacion);
}

/** fetch con  Authorization: Bearer <token>. Si el servidor responde 401, renueva el token y reintenta una vez. */
export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const enviar = async (forzarRenovacion: boolean) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${await obtenerToken(forzarRenovacion)}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(`${API_BASE}${path}`, { ...init, headers });
  };
  let respuesta = await enviar(false);
  if (respuesta.status === 401) respuesta = await enviar(true);

  // Si llega HTML en vez de JSON, la petición no está llegando a la API (la responde un servidor estático).
  if ((respuesta.headers.get('content-type') ?? '').includes('text/html')) {
    throw new Error(
      `La API respondió una página HTML (HTTP ${respuesta.status}) desde ${respuesta.url}. ` +
        `Revisa que apunte a tu servidor (VITE_API_BASE) y que esté desplegado.`
    );
  }
  return respuesta;
}

/** Datos privados de la usuaria autenticada (GET /api/mis-datos). */
export async function obtenerDatosPrivados() {
  const respuesta = await authFetch('/api/mis-datos');
  if (!respuesta.ok) {
    const { error } = await respuesta.json().catch(() => ({ error: '' }));
    throw new Error(error || 'No se pudieron obtener tus datos.');
  }
  return respuesta.json();
}
