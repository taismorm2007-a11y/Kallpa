/**
 * misDatos.ts — GET /api/mis-datos
 *
 * Devuelve SOLO los datos de la usuaria autenticada, leídos de Firestore con firebase-admin
 * (el SDK admin se salta las reglas de seguridad, por eso la ruta se fija estrictamente a
 * users/{uid} usando el uid que salió del token verificado, nunca uno enviado por el cliente).
 */
import fs from 'fs';
import path from 'path';
import type { Express } from 'express';
import { getApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { ensureFirebaseAdmin, verificarToken } from './auth.ts';

const LIMITE_DOCS = 500;

function getFirestoreDatabaseId(): string | undefined {
  if (process.env.FIRESTORE_DATABASE_ID) return process.env.FIRESTORE_DATABASE_ID;
  try {
    const cfg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8')
    );
    return typeof cfg.firestoreDatabaseId === 'string' ? cfg.firestoreDatabaseId : undefined;
  } catch {
    return undefined;
  }
}

export function registerMisDatosRoute(app: Express): void {
  app.get('/api/mis-datos', verificarToken, async (req, res) => {
    const uidReal = req.uid; // viene del token verificado: nadie puede falsificarlo
    if (!uidReal) {
      res.status(401).json({ error: 'Acceso denegado.' });
      return;
    }

    try {
      ensureFirebaseAdmin();
      const dbId = getFirestoreDatabaseId();
      const firestore = dbId ? getFirestore(getApp(), dbId) : getFirestore(getApp());
      const userRef = firestore.collection('users').doc(uidReal);

      const [perfil, records, quotes] = await Promise.all([
        userRef.get(),
        userRef.collection('records').orderBy('createdAt', 'desc').limit(LIMITE_DOCS).get(),
        userRef.collection('quotes').orderBy('createdAt', 'desc').limit(LIMITE_DOCS).get(),
      ]);

      res.json({
        uid: uidReal,
        perfil: perfil.exists ? perfil.data() : null,
        records: records.docs.map((d) => ({ id: d.id, ...d.data() })),
        quotes: quotes.docs.map((d) => ({ id: d.id, ...d.data() })),
      });
    } catch (err) {
      console.error('[mis-datos] error leyendo Firestore:', err);
      res.status(500).json({ error: 'No se pudieron leer tus datos.' });
    }
  });
}
