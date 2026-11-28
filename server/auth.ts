/**
 * auth.ts — Guardia de seguridad del servidor.
 *
 * El cliente envía el ID token de Firebase en  Authorization: Bearer <token>.
 * Aquí se verifica con firebase-admin y se deja el uid REAL en req.uid
 * (viene del token firmado por Google: nadie puede falsificarlo).
 *
 * Variables de entorno (en Render → Environment):
 *   FIREBASE_SERVICE_ACCOUNT  JSON completo de la cuenta de servicio (una sola línea)
 *   ADMIN_UIDS                (opcional) uids separados por coma con acceso a rutas heredadas
 */
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

declare module 'express-serve-static-core' {
  interface Request {
    /** uid verificado del usuario autenticado (solo existe tras verificarToken). */
    uid?: string;
  }
}

function getFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  try {
    const cfg = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), 'firebase-applet-config.json'),
        'utf-8'
      )
    ) as { projectId?: unknown };
    if (
      typeof cfg.projectId === 'string' &&
      cfg.projectId.trim() &&
      cfg.projectId !== 'remixed-project-id'
    ) {
      return cfg.projectId.trim();
    }
  } catch {
    // ignore missing config file
  }
  return '';
}

/** Inicializa firebase-admin una sola vez, la primera vez que se necesita. */
export function ensureFirebaseAdmin(): void {
  if (getApps().length > 0) return;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (raw) {
    const serviceAccount = JSON.parse(raw);
    // Al pegar el JSON en Render, los saltos de línea de la clave pueden llegar como "\\n".
    if (typeof serviceAccount.private_key === 'string') {
      serviceAccount.private_key = serviceAccount.private_key.replace(
        /\\n/g,
        '\n'
      );
    }
    initializeApp({ credential: cert(serviceAccount) });
    return;
  }

  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error(
      'Falta projectId en firebase-applet-config.json o FIREBASE_SERVICE_ACCOUNT.'
    );
  }
  // verifyIdToken(token) solo necesita projectId y funciona sin clave de servicio ni IAM.
  initializeApp({ projectId });
}

/** Middleware: exige un ID token de Firebase válido. */
export async function verificarToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const headerAuth = req.headers.authorization;
  if (!headerAuth || !headerAuth.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Acceso denegado. Falta el token.' });
    return;
  }
  const token = headerAuth.slice('Bearer '.length).trim();

  try {
    ensureFirebaseAdmin();
  } catch (err) {
    console.error('[auth] firebase-admin no está configurado:', err);
    res
      .status(500)
      .json({ error: 'La autenticación del servidor no está configurada.' });
    return;
  }

  try {
    // Comprueba firma, emisor, que no esté alterado y que no haya expirado.
    const decoded = await getAuth(getApp()).verifyIdToken(token);
    req.uid = decoded.uid;
    next();
  } catch {
    // 401 (y no 403) para que el cliente sepa que debe renovar el token.
    res.status(401).json({ error: 'Token inválido o expirado.' });
  }
}

/** Middleware: solo uids listados en ADMIN_UIDS (rutas heredadas del JSON global). */
export const soloAdmin: RequestHandler = (req, res, next) => {
  const admins = (process.env.ADMIN_UIDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (req.uid && admins.includes(req.uid)) {
    next();
    return;
  }
  res.status(403).json({ error: 'No tienes permiso para esta acción.' });
};

/**
 * Compuerta para montar en app.use('/api', ...):
 *  - rutas públicas: pasan sin token (health, webhook de WhatsApp)
 *  - rutas de la usuaria: token válido de Firebase
 *  - cualquier otra (heredadas, usan el JSON global compartido): token válido + admin
 * Los patrones se prueban contra req.path, que dentro de app.use('/api') va sin el prefijo.
 */
export function guardiaApi(publicas: RegExp[], deUsuaria: RegExp[]): RequestHandler {
  return (req, res, next) => {
    if (publicas.some((r) => r.test(req.path))) return next();
    void verificarToken(req, res, (err?: unknown) => {
      if (err) return next(err);
      if (deUsuaria.some((r) => r.test(req.path))) return next();
      soloAdmin(req, res, next);
    });
  };
}
