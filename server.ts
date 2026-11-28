import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import type {
  BlockCategory,
  BusinessRecord,
  EmprendimientoTipo,
  MinkaShift,
  PricingCalculationRequest,
  SavedQuote,
} from './src/types/kallpa.ts';
import {
  createEmptySemana,
  createSuggestedSemana,
  getCachedSummary,
  getTodayDateISO,
  readDatabase,
  resetDatabase,
  writeDatabase,
} from './server/db.ts';
import { calculateProductPricing } from './server/financeMath.ts';
import {
  extractConceptFromTransferMessage,
  formatWhatsAppClientTxt,
  parseWhatsAppTxtExport,
} from './server/whatsappTxtParser.ts';
import {
  processKallpaInput,
  type ProcessInputRequest,
} from './server/kallpaEngine.ts';
import { guardiaApi } from './server/auth.ts';
import { registerMisDatosRoute } from './server/misDatos.ts';
import { toFriendlySpanishAiError } from './server/aiClient.ts';

const PORT = Number(process.env.PORT || 3000);
const VALID_CATEGORIES: BlockCategory[] = [
  'vacio',
  'trabajo',
  'cuidado',
  'descanso',
];
const VALID_BUSINESS_TYPES: EmprendimientoTipo[] = [
  'comida',
  'ropa',
  'calzado',
  'otros',
];

async function startServer() {
  const app = express();

  // CORS: la app Android/iOS (Capacitor) llama a esta API desde otro origen.
  // Es seguro abrirlo porque la API se protege con el token Bearer, no con cookies.
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204); // preflight: responde antes de pedir token
      return;
    }
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'kallpa-app' });
  });

  // ── Seguridad ──────────────────────────────────────────────────────────────
  // Todo /api exige un ID token de Firebase válido, salvo health y el webhook de WhatsApp.
  // Las rutas de la usuaria son "sin estado" (el cliente manda sus datos y Firestore los guarda).
  // Cualquier otra ruta usa el JSON global compartido (data/kallpa-db.json): solo admins.
  const RUTAS_PUBLICAS = [/^\/health$/, /^\/webhook\//];
  const RUTAS_DE_USUARIA = [
    /^\/mis-datos$/,
    /^\/chat$/,
    /^\/transcribe$/,
    /^\/pricing\/calculate$/,
    /^\/whatsapp\/parse-txt$/,
  ];
  app.use('/api', guardiaApi(RUTAS_PUBLICAS, RUTAS_DE_USUARIA));

  registerMisDatosRoute(app);

  app.get('/api/dashboard', (_req, res) => {
    const db = readDatabase();
    const summary = getCachedSummary(db);
    res.json({ db, summary });
  });

  // Explicit user authorization to read exported WhatsApp chats for transfers & "cliente" filtering
  app.post('/api/whatsapp/authorize', (req, res) => {
    const authorized = Boolean(req.body?.authorized);
    const db = readDatabase();
    db.whatsapp.accesoAutorizado = authorized;
    db.whatsapp.fechaAutorizacion = authorized
      ? new Date().toISOString()
      : undefined;
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  // Import WhatsApp .txt export: filters ONLY users containing "cliente" & detects transfers into Ingresos
  app.post('/api/whatsapp/import-txt', (req, res) => {
    const db = readDatabase();
    if (!db.whatsapp.accesoAutorizado) {
      res.status(403).json({
        error:
          'Primero autoriza el acceso a tus chats de WhatsApp para leer mensajes de clientes y pagos por transferencia.',
      });
      return;
    }

    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const fileName =
      typeof req.body?.fileName === 'string'
        ? req.body.fileName.slice(0, 120)
        : 'chat-whatsapp.txt';
    const autoAddTransfers = req.body?.autoAddTransfers !== false;

    if (!content.trim()) {
      res.status(400).json({
        error: 'El archivo o texto de WhatsApp está vacío.',
      });
      return;
    }

    const parsed = parseWhatsAppTxtExport(content.slice(0, 2_000_000));
    const existingSignatures = new Set(
      db.whatsapp.mensajesClientes.map(
        (m) => `${m.fechaTexto}|${m.horaTexto}|${m.usuario}|${m.mensaje}`
      )
    );
    const existingRecordSignatures = new Set(
      db.records.map((r) => `${r.fechaISO}|${r.hora}|${r.textoOriginal}`)
    );

    let nuevosMensajesClientes = 0;
    let nuevasTransferenciasAgregadas = 0;

    for (const msg of parsed.mensajesClientes) {
      const sig = `${msg.fechaTexto}|${msg.horaTexto}|${msg.usuario}|${msg.mensaje}`;
      const recSig = `${msg.fechaISO}|${msg.horaTexto}|${msg.mensaje}`;

      let addedToIncome = false;
      if (autoAddTransfers && msg.esTransferencia && msg.montoDetectado > 0) {
        if (!existingRecordSignatures.has(recSig)) {
          const newRec: BusinessRecord = {
            id: `rec-wa-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            fechaISO: msg.fechaISO,
            hora: msg.horaTexto,
            fuente: 'whatsapp_txt',
            metodoPago: 'transferencia',
            clienteNombre: msg.usuario,
            producto: extractConceptFromTransferMessage(msg.mensaje, msg.usuario),
            ventas: msg.montoDetectado,
            gastos: 0,
            gananciaNeta: msg.montoDetectado,
            horasTrabajo: 0,
            horasCuidado: 0,
            gananciaPorHora: 0,
            semaforo: 'verde',
            textoOriginal: msg.mensaje,
            notas: msg.medioTransferencia
              ? `Transferencia detectada (${msg.medioTransferencia})`
              : 'Transferencia detectada en WhatsApp',
          };
          db.records.unshift(newRec);
          existingRecordSignatures.add(recSig);
          addedToIncome = true;
          nuevasTransferenciasAgregadas += 1;
        } else {
          addedToIncome = true;
        }
      }

      if (!existingSignatures.has(sig)) {
        db.whatsapp.mensajesClientes.unshift({
          ...msg,
          agregadoAIngresos: addedToIncome,
        });
        existingSignatures.add(sig);
        nuevosMensajesClientes += 1;
      }
    }

    db.whatsapp.ultimoArchivo = fileName;
    writeDatabase(db);

    res.json({
      db,
      summary: getCachedSummary(db),
      stats: {
        totalMensajesLeidos: parsed.totalMensajesLeidos,
        mensajesConPalabraCliente: parsed.mensajesClientes.length,
        nuevosMensajesClientes,
        transferenciasDetectadas: parsed.transferenciasDetectadas,
        nuevasTransferenciasAgregadas,
      },
    });
  });

  // Stateless parse for authenticated per-user Firestore clients
  app.post('/api/whatsapp/parse-txt', (req, res) => {
    const authorized = Boolean(req.body?.authorized);
    if (!authorized) {
      res.status(403).json({
        error:
          'Primero autoriza el acceso a tus chats de WhatsApp para leer mensajes de clientes y pagos por transferencia.',
      });
      return;
    }

    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    const autoAddTransfers = req.body?.autoAddTransfers !== false;
    if (!content.trim()) {
      res.status(400).json({
        error: 'El archivo o texto de WhatsApp está vacío.',
      });
      return;
    }

    const existingMsgSigs = new Set<string>(
      Array.isArray(req.body?.existingMessageSignatures)
        ? req.body.existingMessageSignatures.filter(
            (s: unknown): s is string => typeof s === 'string'
          )
        : []
    );
    const existingRecSigs = new Set<string>(
      Array.isArray(req.body?.existingRecordSignatures)
        ? req.body.existingRecordSignatures.filter(
            (s: unknown): s is string => typeof s === 'string'
          )
        : []
    );

    const parsed = parseWhatsAppTxtExport(content.slice(0, 2_000_000));
    const newMessages = [];
    const newTransferRecords: BusinessRecord[] = [];

    for (const msg of parsed.mensajesClientes) {
      const sig = `${msg.fechaTexto}|${msg.horaTexto}|${msg.usuario}|${msg.mensaje}`;
      const recSig = `${msg.fechaISO}|${msg.horaTexto}|${msg.mensaje}`;

      let addedToIncome = false;
      if (autoAddTransfers && msg.esTransferencia && msg.montoDetectado > 0) {
        if (!existingRecSigs.has(recSig)) {
          const newRec: BusinessRecord = {
            id: `rec-wa-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
            fechaISO: msg.fechaISO,
            hora: msg.horaTexto,
            fuente: 'whatsapp_txt',
            metodoPago: 'transferencia',
            clienteNombre: msg.usuario,
            producto: extractConceptFromTransferMessage(msg.mensaje, msg.usuario),
            ventas: msg.montoDetectado,
            gastos: 0,
            gananciaNeta: msg.montoDetectado,
            horasTrabajo: 0,
            horasCuidado: 0,
            gananciaPorHora: 0,
            semaforo: 'verde',
            textoOriginal: msg.mensaje,
            notas: msg.medioTransferencia
              ? `Transferencia detectada (${msg.medioTransferencia})`
              : 'Transferencia detectada en WhatsApp',
          };
          newTransferRecords.push(newRec);
          existingRecSigs.add(recSig);
        }
        addedToIncome = true;
      }

      if (!existingMsgSigs.has(sig)) {
        newMessages.push({
          ...msg,
          agregadoAIngresos: addedToIncome,
        });
        existingMsgSigs.add(sig);
      }
    }

    res.json({
      newMessages,
      newTransferRecords,
      stats: {
        totalMensajesLeidos: parsed.totalMensajesLeidos,
        mensajesConPalabraCliente: parsed.mensajesClientes.length,
        nuevosMensajesClientes: newMessages.length,
        transferenciasDetectadas: parsed.transferenciasDetectadas,
        nuevasTransferenciasAgregadas: newTransferRecords.length,
      },
    });
  });

  // Export ONLY messages from WhatsApp users whose username contains "cliente" as .txt
  app.get('/api/whatsapp/export-txt', (_req, res) => {
    const db = readDatabase();
    const txtContent = formatWhatsAppClientTxt(db.whatsapp.mensajesClientes);
    const today = getTodayDateISO(0);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="whatsapp-clientes-${today}.txt"`
    );
    res.send(txtContent);
  });

  app.post('/api/whatsapp/export-txt', (req, res) => {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const txtContent = formatWhatsAppClientTxt(messages);
    const today = getTodayDateISO(0);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="whatsapp-clientes-${today}.txt"`
    );
    res.send(txtContent);
  });

  app.post('/api/whatsapp/sync-transfer/:id', (req, res) => {
    const id = req.params.id;
    const db = readDatabase();
    const msg = db.whatsapp.mensajesClientes.find((m) => m.id === id);
    if (!msg) {
      res.status(404).json({ error: 'Mensaje no encontrado.' });
      return;
    }
    if (!msg.agregadoAIngresos && msg.montoDetectado > 0) {
      const newRec: BusinessRecord = {
        id: `rec-wa-${Date.now()}`,
        fechaISO: msg.fechaISO,
        hora: msg.horaTexto,
        fuente: 'whatsapp_txt',
        metodoPago: 'transferencia',
        clienteNombre: msg.usuario,
        producto: extractConceptFromTransferMessage(msg.mensaje, msg.usuario),
        ventas: msg.montoDetectado,
        gastos: 0,
        gananciaNeta: msg.montoDetectado,
        horasTrabajo: 0,
        horasCuidado: 0,
        gananciaPorHora: 0,
        semaforo: 'verde',
        textoOriginal: msg.mensaje,
        notas: msg.medioTransferencia
          ? `Transferencia (${msg.medioTransferencia})`
          : 'Transferencia WhatsApp',
      };
      db.records.unshift(newRec);
      msg.agregadoAIngresos = true;
      writeDatabase(db);
    }
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.delete('/api/whatsapp/messages', (_req, res) => {
    const db = readDatabase();
    db.whatsapp.mensajesClientes = [];
    db.whatsapp.ultimoArchivo = undefined;
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const audioBase64 =
        typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const audioMimeType =
        typeof req.body?.audioMimeType === 'string'
          ? req.body.audioMimeType
          : undefined;
      if (!audioBase64) {
        res.status(400).json({ error: 'No se recibió audio para transcribir.' });
        return;
      }
      const { transcribeValidatedAudio } = await import('./server/inputReader.ts');
      const { transcript } = await transcribeValidatedAudio(
        audioBase64,
        audioMimeType
      );
      res.json({ transcript });
    } catch (err) {
      console.error('[server] /api/transcribe error:', err);
      const friendly = toFriendlySpanishAiError(err, 'audio');
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const body = req.body ?? {};
      const inputType = body.inputType;
      if (
        inputType !== 'text' &&
        inputType !== 'button' &&
        inputType !== 'audio' &&
        inputType !== 'image'
      ) {
        res.status(400).json({ error: 'Tipo de entrada inválido.' });
        return;
      }

      const payload: ProcessInputRequest = {
        channel: 'web',
        inputType,
        text: typeof body.text === 'string' ? body.text.slice(0, 2000) : undefined,
        buttonPayload:
          typeof body.buttonPayload === 'string'
            ? body.buttonPayload.slice(0, 300)
            : undefined,
        audioBase64:
          typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined,
        audioMimeType:
          typeof body.audioMimeType === 'string'
            ? body.audioMimeType
            : undefined,
        audioDurationSec:
          typeof body.audioDurationSec === 'number' &&
          Number.isFinite(body.audioDurationSec)
            ? Math.max(1, body.audioDurationSec)
            : undefined,
        imageBase64:
          typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
        imageMimeType:
          typeof body.imageMimeType === 'string'
            ? body.imageMimeType
            : undefined,
        clientDb:
          body.clientDb && typeof body.clientDb === 'object'
            ? body.clientDb
            : undefined,
      };

      const result = await processKallpaInput(payload);
      res.json(result);
    } catch (err) {
      console.error('[server] /api/chat error:', err);
      const context =
        req.body?.inputType === 'audio'
          ? 'audio'
          : req.body?.inputType === 'image'
            ? 'image'
            : 'chat';
      const friendly = toFriendlySpanishAiError(err, context);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  app.get('/api/webhook/whatsapp', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || 'kallpa-verify';

    if (
      mode === 'subscribe' &&
      token === expectedToken &&
      typeof challenge === 'string'
    ) {
      res.status(200).send(challenge);
      return;
    }
    res.status(403).json({ error: 'Verificación de webhook no autorizada.' });
  });

  app.post('/api/webhook/whatsapp', async (req, res) => {
    try {
      const body = req.body ?? {};
      let textMessage = '';
      let isButton = false;

      const waMsg = body?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
      if (waMsg) {
        if (waMsg.type === 'text' && typeof waMsg.text?.body === 'string') {
          textMessage = waMsg.text.body;
        } else if (
          waMsg.type === 'interactive' &&
          typeof waMsg.interactive?.button_reply?.title === 'string'
        ) {
          textMessage = waMsg.interactive.button_reply.title;
          isButton = true;
        }
      } else if (typeof body.Body === 'string') {
        textMessage = body.Body;
      } else if (typeof body.text === 'string') {
        textMessage = body.text;
      }

      if (!textMessage.trim()) {
        res.status(400).json({
          error:
            'El payload del webhook no contiene texto procesable (waMsg.text.body, Twilio Body o text).',
        });
        return;
      }

      const result = await processKallpaInput({
        channel: 'whatsapp_webhook',
        inputType: isButton ? 'button' : 'text',
        text: textMessage.slice(0, 2000),
      });

      res.json({
        provider: waMsg
          ? 'whatsapp_cloud_api'
          : body.Body
            ? 'twilio_sandbox'
            : 'webhook_json',
        replyText: result.replyMessage.text,
        buttons: result.replyMessage.buttons ?? [],
        semaforo: result.replyMessage.semaforoBadge ?? null,
        pipelineTrace: result.pipelineTrace,
        summary: result.summary,
      });
    } catch (err) {
      console.error('[server] /api/webhook/whatsapp error:', err);
      const friendly = toFriendlySpanishAiError(err, 'chat');
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Pricing Calculator by Business Type (Comida kg/g, Ropa tallas, Calzado tallas, Otros)
  app.post('/api/pricing/calculate', (req, res) => {
    const body = req.body ?? {};
    const tipo = VALID_BUSINESS_TYPES.includes(body.tipoEmprendimiento)
      ? (body.tipoEmprendimiento as EmprendimientoTipo)
      : 'comida';

    const requestPayload: PricingCalculationRequest = {
      tipoEmprendimiento: tipo,
      nombreProducto:
        typeof body.nombreProducto === 'string' ? body.nombreProducto : 'Producto',
      unidadTrabajo:
        typeof body.unidadTrabajo === 'string' ? body.unidadTrabajo : 'unidad',
      cantidadProducida: Number(body.cantidadProducida) || 1,
      costoHoraTrabajo: Number(body.costoHoraTrabajo) || 0,
      horasTrabajo: Number(body.horasTrabajo) || 1,
      materiales: Array.isArray(body.materiales)
        ? body.materiales.slice(0, 25).map((m: Record<string, unknown>, idx: number) => ({
            id: typeof m.id === 'string' ? m.id : `mat-${idx}`,
            nombre: typeof m.nombre === 'string' ? m.nombre.slice(0, 60) : 'Material',
            cantidad: typeof m.cantidad === 'string' ? m.cantidad.slice(0, 20) : '1',
            unidad: typeof m.unidad === 'string' ? m.unidad.slice(0, 20) : 'unid',
            costo: Number(m.costo) || 0,
          }))
        : [],
      margenNegocioPct: Number(body.margenNegocioPct) || 0,
    };

    const result = calculateProductPricing(requestPayload);
    if (body.stateless === true) {
      res.json({ result, fechaISO: getTodayDateISO(0) });
      return;
    }

    const db = readDatabase();
    db.emprendedora.tipoEmprendimiento = tipo;

    if (body.saveQuote === true) {
      const saved: SavedQuote = {
        ...result,
        id: `quote-${Date.now()}`,
        fechaISO: getTodayDateISO(0),
        materiales: requestPayload.materiales,
      };
      db.quotes.unshift(saved);
    }

    writeDatabase(db);
    res.json({ result, db, summary: getCachedSummary(db) });
  });

  app.delete('/api/pricing/quotes/:id', (req, res) => {
    const id = req.params.id;
    const db = readDatabase();
    db.quotes = db.quotes.filter((q) => q.id !== id);
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.delete('/api/records/:id', (req, res) => {
    const id = req.params.id;
    const db = readDatabase();
    db.records = db.records.filter((r) => r.id !== id);
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/semana/toggle', (req, res) => {
    const { dia, slot, category } = req.body ?? {};
    if (
      typeof dia !== 'string' ||
      (slot !== 'manana' && slot !== 'tarde' && slot !== 'noche')
    ) {
      res.status(400).json({ error: 'Parámetros de bloque inválidos.' });
      return;
    }
    const validSlot: 'manana' | 'tarde' | 'noche' = slot;

    const db = readDatabase();
    const dayObj = db.semana.find((d) => d.dia === dia);
    if (!dayObj) {
      res.status(404).json({ error: 'Día no encontrado.' });
      return;
    }

    if (typeof category === 'string' && VALID_CATEGORIES.includes(category as BlockCategory)) {
      dayObj.bloques[validSlot] = category as BlockCategory;
    } else {
      const current = dayObj.bloques[validSlot];
      const nextIdx =
        (VALID_CATEGORIES.indexOf(current) + 1) % VALID_CATEGORIES.length;
      dayObj.bloques[validSlot] = VALID_CATEGORIES[nextIdx];
    }

    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/semana/clear', (_req, res) => {
    const db = readDatabase();
    db.semana = createEmptySemana();
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/semana/suggest', (_req, res) => {
    const db = readDatabase();
    db.semana = createSuggestedSemana();
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/minka/toggle', (req, res) => {
    const { id } = req.body ?? {};
    if (typeof id !== 'string') {
      res.status(400).json({ error: 'ID de turno inválido.' });
      return;
    }
    const db = readDatabase();
    const shift = db.minkaShifts.find((s) => s.id === id);
    if (!shift) {
      res.status(404).json({ error: 'Turno no encontrado.' });
      return;
    }
    shift.estado = shift.estado === 'disponible' ? 'reservado' : 'disponible';
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/minka/create', (req, res) => {
    const { vecina, zona, dia, horario, horas, tipo } = req.body ?? {};
    if (
      typeof vecina !== 'string' ||
      !vecina.trim() ||
      typeof dia !== 'string' ||
      !dia.trim() ||
      typeof horario !== 'string' ||
      !horario.trim() ||
      typeof horas !== 'number' ||
      !Number.isFinite(horas) ||
      horas <= 0 ||
      (tipo !== 'ofrece' && tipo !== 'solicita')
    ) {
      res.status(400).json({ error: 'Completa todos los campos del turno.' });
      return;
    }

    const db = readDatabase();
    const newShift: MinkaShift = {
      id: `minka-${Date.now()}`,
      vecina: vecina.trim().slice(0, 60),
      zona:
        typeof zona === 'string' && zona.trim()
          ? zona.trim().slice(0, 60)
          : 'Zona local',
      dia: dia.trim().slice(0, 20),
      horario: horario.trim().slice(0, 30),
      horas: Math.max(0.5, Math.min(12, horas)),
      tipo,
      estado: 'disponible',
    };
    db.minkaShifts.unshift(newShift);
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.delete('/api/minka/:id', (req, res) => {
    const id = req.params.id;
    const db = readDatabase();
    db.minkaShifts = db.minkaShifts.filter((s) => s.id !== id);
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/profile', (req, res) => {
    const { nombre, negocio, ciudad } = req.body ?? {};
    const db = readDatabase();
    if (typeof nombre === 'string') {
      db.emprendedora.nombre = nombre.trim().slice(0, 60);
    }
    if (typeof negocio === 'string') {
      db.emprendedora.negocio = negocio.trim().slice(0, 80);
    }
    if (typeof ciudad === 'string') {
      db.emprendedora.ciudad = ciudad.trim().slice(0, 60);
    }
    db.emprendedora.onboardingCompleted = Boolean(
      db.emprendedora.nombre ||
        db.emprendedora.negocio ||
        db.emprendedora.ciudad
    );
    writeDatabase(db);
    res.json({ db, summary: getCachedSummary(db) });
  });

  app.post('/api/reset', (_req, res) => {
    const db = resetDatabase();
    res.json({ db, summary: getCachedSummary(db) });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kallpa server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kallpa server:', err);
  process.exit(1);
});
