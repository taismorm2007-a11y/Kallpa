import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import type {
  BlockCategory,
  BusinessRecord,
  ChatMessage,
  EmprendimientoTipo,
  KallpaDatabase,
  MinkaShift,
  PendingConfirmation,
  PendingQuoteDraft,
  RespiroCheckin,
  SavedQuote,
  SemanaDay,
  WhatsAppClientMessage,
} from '../types/kallpa';
import { getTodayDateISOClient } from '../utils/summaryCalc';

export interface RegistrationMetadata {
  username?: string;
  nombre?: string;
  negocio?: string;
  ciudad?: string;
  tipoEmprendimiento?: EmprendimientoTipo;
}

export interface ChatTurnMutationPayload {
  userMessage: ChatMessage;
  replyMessage: ChatMessage;
  addedRecord?: BusinessRecord;
  addedQuote?: SavedQuote;
  addedRespiro?: RespiroCheckin;
  changedSemanaDay?: SemanaDay;
  profileUpdated?: boolean;
  updatedProfile?: KallpaDatabase['emprendedora'];
  draftsChanged?: boolean;
  pendingConfirmation: PendingConfirmation | null;
  pendingQuoteDraft: PendingQuoteDraft | null;
}

const VALID_BUSINESS_TYPES: EmprendimientoTipo[] = [
  'comida',
  'ropa',
  'calzado',
  'otros',
];
const VALID_CATEGORIES: BlockCategory[] = [
  'vacio',
  'trabajo',
  'cuidado',
  'descanso',
];

function toSafeId(raw: string | undefined, prefix: string): string {
  const cleaned = (raw ?? '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
  if (cleaned && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

function toTimestampMs(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (
    ts &&
    typeof ts === 'object' &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function clampFechaISO(val: string | undefined): string {
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return val;
  }
  return getTodayDateISOClient(0);
}

function clampHora(val: string | undefined): string {
  if (typeof val === 'string' && val.trim()) {
    return val.trim().slice(0, 5);
  }
  return '12:00';
}

function safeNum(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function createEmptySemanaClient(): SemanaDay[] {
  const dias = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  return dias.map((dia, idx) => ({
    dia,
    fechaLabel: `Día ${idx + 1}`,
    bloques: { manana: 'vacio', tarde: 'vacio', noche: 'vacio' },
  }));
}

export function createSuggestedSemanaClient(): SemanaDay[] {
  return [
    {
      dia: 'Lun',
      fechaLabel: 'Día 1',
      bloques: { manana: 'cuidado', tarde: 'trabajo', noche: 'descanso' },
    },
    {
      dia: 'Mar',
      fechaLabel: 'Día 2',
      bloques: { manana: 'cuidado', tarde: 'trabajo', noche: 'cuidado' },
    },
    {
      dia: 'Mié',
      fechaLabel: 'Día 3',
      bloques: { manana: 'trabajo', tarde: 'trabajo', noche: 'descanso' },
    },
    {
      dia: 'Jue',
      fechaLabel: 'Día 4',
      bloques: { manana: 'cuidado', tarde: 'trabajo', noche: 'descanso' },
    },
    {
      dia: 'Vie',
      fechaLabel: 'Día 5',
      bloques: { manana: 'trabajo', tarde: 'trabajo', noche: 'cuidado' },
    },
    {
      dia: 'Sáb',
      fechaLabel: 'Día 6',
      bloques: { manana: 'trabajo', tarde: 'cuidado', noche: 'descanso' },
    },
    {
      dia: 'Dom',
      fechaLabel: 'Día 7',
      bloques: { manana: 'descanso', tarde: 'cuidado', noche: 'descanso' },
    },
  ];
}

function createWelcomeMessage(): ChatMessage {
  return {
    id: 'msg-welcome-1',
    sender: 'kallpa',
    timestamp: '09:00',
    inputType: 'text',
    text:
      '¡Hola! Soy Kallpa, tu asistente para cuidar tu negocio y tu tiempo en familia.\n' +
      'Puedes dictarme pagos en efectivo por voz (ej. "Pago de arreglo floral 85 soles en efectivo"), enviarme fotos de tu cuadernillo o recetas para calcular precios, y conectar tus chats de WhatsApp (.txt) para detectar transferencias.',
    buttons: [
      {
        id: 'btn-hoy',
        label: '¿Cuánto gané hoy?',
        payload: '¿Cuánto gané hoy?',
      },
      {
        id: 'btn-semana',
        label: '¿Cómo voy en la semana?',
        payload: '¿Estoy ganando en la semana?',
      },
      {
        id: 'btn-hora',
        label: '¿Cuánto vale mi hora?',
        payload: '¿Cuánto vale mi hora?',
      },
    ],
  };
}

function buildRecordPayload(uid: string, rec: BusinessRecord) {
  const payload: Record<string, unknown> = {
    uid,
    fechaISO: clampFechaISO(rec.fechaISO),
    hora: clampHora(rec.hora),
    fuente: rec.fuente || 'texto',
    metodoPago:
      rec.metodoPago === 'transferencia' || rec.metodoPago === 'otro'
        ? rec.metodoPago
        : 'efectivo',
    producto: (rec.producto || 'Ventas del día').trim().slice(0, 80),
    ventas: Math.max(0, safeNum(rec.ventas, 0)),
    gastos: Math.max(0, safeNum(rec.gastos, 0)),
    gananciaNeta: safeNum(rec.gananciaNeta, 0),
    horasTrabajo: Math.max(0, safeNum(rec.horasTrabajo, 0)),
    horasCuidado: Math.max(0, safeNum(rec.horasCuidado, 0)),
    gananciaPorHora: safeNum(rec.gananciaPorHora, 0),
    semaforo:
      rec.semaforo === 'verde' ||
      rec.semaforo === 'ambar' ||
      rec.semaforo === 'rojo'
        ? rec.semaforo
        : 'verde',
    textoOriginal: (rec.textoOriginal || '').slice(0, 1000),
    createdAt: serverTimestamp(),
  };

  if (typeof rec.clienteNombre === 'string' && rec.clienteNombre.trim()) {
    payload.clienteNombre = rec.clienteNombre.trim().slice(0, 80);
  }
  if (typeof rec.notas === 'string' && rec.notas.trim()) {
    payload.notas = rec.notas.trim().slice(0, 200);
  }

  return payload;
}

function buildQuotePayload(uid: string, quote: SavedQuote) {
  return {
    uid,
    fechaISO: clampFechaISO(quote.fechaISO),
    tipoEmprendimiento: VALID_BUSINESS_TYPES.includes(quote.tipoEmprendimiento)
      ? quote.tipoEmprendimiento
      : 'comida',
    nombreProducto: (quote.nombreProducto || 'Producto').trim().slice(0, 80),
    unidadTrabajo: (quote.unidadTrabajo || 'unidad').trim().slice(0, 40),
    cantidadProducida: Math.max(0.1, safeNum(quote.cantidadProducida, 1)),
    costoHoraTrabajo: Math.max(0, safeNum(quote.costoHoraTrabajo, 0)),
    horasTrabajo: Math.max(0, safeNum(quote.horasTrabajo, 1)),
    costoManoObra: Math.max(0, safeNum(quote.costoManoObra, 0)),
    costoMateriales: Math.max(0, safeNum(quote.costoMateriales, 0)),
    costoBaseTotal: Math.max(0, safeNum(quote.costoBaseTotal, 0)),
    margenNegocioPct: Math.min(
      200,
      Math.max(0, safeNum(quote.margenNegocioPct, 0))
    ),
    montoMargen: Math.max(0, safeNum(quote.montoMargen, 0)),
    precioSugeridoTotal: Math.max(0, safeNum(quote.precioSugeridoTotal, 0)),
    precioSugeridoPorUnidad: Math.max(
      0,
      safeNum(quote.precioSugeridoPorUnidad, 0)
    ),
    gananciaTotalConPrecioSugerido: safeNum(
      quote.gananciaTotalConPrecioSugerido,
      0
    ),
    gananciaPorHoraEfectiva: safeNum(quote.gananciaPorHoraEfectiva, 0),
    semaforo:
      quote.semaforo === 'verde' ||
      quote.semaforo === 'ambar' ||
      quote.semaforo === 'rojo'
        ? quote.semaforo
        : 'verde',
    materiales: (quote.materiales ?? []).slice(0, 25).map((m, idx) => ({
      id: String(m.id || `mat-${idx}`),
      nombre: String(m.nombre || 'Material').slice(0, 60),
      cantidad: String(m.cantidad || '1').slice(0, 20),
      unidad: String(m.unidad || 'unid').slice(0, 20),
      costo: Math.max(0, safeNum(m.costo, 0)),
      tieneCosto: Boolean(m.tieneCosto ?? true),
    })),
    createdAt: serverTimestamp(),
  };
}

function buildChatMessagePayload(uid: string, msg: ChatMessage) {
  const payload: Record<string, unknown> = {
    uid,
    sender: msg.sender === 'user' ? 'user' : 'kallpa',
    timestamp: (msg.timestamp || '12:00').slice(0, 10),
    inputType:
      msg.inputType === 'audio' ||
      msg.inputType === 'image' ||
      msg.inputType === 'button'
        ? msg.inputType
        : 'text',
    text: (msg.text || '').slice(0, 2000),
    createdAt: serverTimestamp(),
  };

  if (typeof msg.transcript === 'string' && msg.transcript.trim()) {
    payload.transcript = msg.transcript.slice(0, 2000);
  }
  if (
    typeof msg.audioDurationSec === 'number' &&
    Number.isFinite(msg.audioDurationSec) &&
    msg.audioDurationSec >= 0
  ) {
    payload.audioDurationSec = msg.audioDurationSec;
  }
  if (Array.isArray(msg.buttons) && msg.buttons.length > 0) {
    payload.buttons = msg.buttons.slice(0, 3).map((b, idx) => ({
      id: String(b.id || `btn-${idx}`),
      label: String(b.label || '').slice(0, 60),
      payload: String(b.payload || '').slice(0, 200),
    }));
  }
  if (msg.semaforoBadge && typeof msg.semaforoBadge === 'object') {
    payload.semaforoBadge = {
      nivel: msg.semaforoBadge.nivel,
      etiqueta: String(msg.semaforoBadge.etiqueta || '').slice(0, 80),
      gananciaPorHora: safeNum(msg.semaforoBadge.gananciaPorHora, 0),
    };
  }

  return payload;
}

function buildDraftPayload(
  uid: string,
  pendingConfirmation: PendingConfirmation | null,
  pendingQuoteDraft: PendingQuoteDraft | null
) {
  const payload: Record<string, unknown> = {
    uid,
    hasPendingConfirmation: Boolean(pendingConfirmation),
    hasPendingQuoteDraft: Boolean(pendingQuoteDraft),
    updatedAt: serverTimestamp(),
  };

  if (pendingConfirmation) {
    payload.pendingConfirmationJson = pendingConfirmation;
  }
  if (pendingQuoteDraft) {
    payload.pendingQuoteDraftJson = pendingQuoteDraft;
  }

  return payload;
}

export async function ensureUserWorkspace(
  user: User,
  registrationMeta?: RegistrationMetadata
): Promise<void> {
  const uid = user.uid;
  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'info');

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  if (!userSnap.exists()) {
    const nombre = (registrationMeta?.nombre || user.displayName || '')
      .trim()
      .slice(0, 60);
    const negocio = (registrationMeta?.negocio || '').trim().slice(0, 80);
    const ciudad = (registrationMeta?.ciudad || '').trim().slice(0, 60);
    const rawUsername = (registrationMeta?.username || '').trim().slice(0, 40);
    const validUsername =
      rawUsername.length >= 3 && /^[a-zA-Z0-9._-]+$/.test(rawUsername)
        ? rawUsername
        : undefined;
    const tipo =
      registrationMeta?.tipoEmprendimiento &&
      VALID_BUSINESS_TYPES.includes(registrationMeta.tipoEmprendimiento)
        ? registrationMeta.tipoEmprendimiento
        : 'comida';

    const userDocPayload: Record<string, unknown> = {
      uid,
      nombre,
      negocio,
      ciudad,
      tipoEmprendimiento: tipo,
      regimenSugerido: 'Por definir según tus ventas',
      onboardingCompleted: Boolean(nombre || negocio || ciudad),
      whatsappAutorizado: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (validUsername) {
      userDocPayload.username = validUsername;
    }

    const batch = writeBatch(db);
    batch.set(userRef, userDocPayload);

    const realEmail =
      user.email && !user.email.endsWith('@usuarios.kallpa.app')
        ? user.email.trim().slice(0, 120)
        : '';

    batch.set(privateRef, {
      uid,
      email: realEmail,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const welcome = createWelcomeMessage();
    batch.set(
      doc(db, 'users', uid, 'messages', welcome.id),
      buildChatMessagePayload(uid, welcome)
    );

    const emptySemana = createEmptySemanaClient();
    emptySemana.forEach((day, idx) => {
      batch.set(doc(db, 'users', uid, 'semana', `day-${idx}`), {
        uid,
        orderIndex: idx,
        dia: day.dia,
        fechaLabel: day.fechaLabel,
        manana: day.bloques.manana,
        tarde: day.bloques.tarde,
        noche: day.bloques.noche,
        updatedAt: serverTimestamp(),
      });
    });

    batch.set(
      doc(db, 'users', uid, 'drafts', 'state'),
      buildDraftPayload(uid, null, null)
    );

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
    }
    return;
  }

  // Ensure private info document exists
  try {
    const privSnap = await getDoc(privateRef);
    if (!privSnap.exists()) {
      const realEmail =
        user.email && !user.email.endsWith('@usuarios.kallpa.app')
          ? user.email.trim().slice(0, 120)
          : '';
      await setDoc(privateRef, {
        uid,
        email: realEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/info`);
  }

  // If returning user registered with new business details, enrich empty fields
  if (registrationMeta) {
    const existing = userSnap.data();
    const nextNombre =
      (registrationMeta.nombre || '').trim().slice(0, 60) ||
      String(existing.nombre || '');
    const nextNegocio =
      (registrationMeta.negocio || '').trim().slice(0, 80) ||
      String(existing.negocio || '');
    const nextCiudad =
      (registrationMeta.ciudad || '').trim().slice(0, 60) ||
      String(existing.ciudad || '');
    const nextTipo =
      registrationMeta.tipoEmprendimiento &&
      VALID_BUSINESS_TYPES.includes(registrationMeta.tipoEmprendimiento)
        ? registrationMeta.tipoEmprendimiento
        : ((existing.tipoEmprendimiento as EmprendimientoTipo) || 'comida');

    const changed =
      nextNombre !== existing.nombre ||
      nextNegocio !== existing.negocio ||
      nextCiudad !== existing.ciudad ||
      nextTipo !== existing.tipoEmprendimiento;

    if (changed) {
      try {
        await updateDoc(userRef, {
          nombre: nextNombre,
          negocio: nextNegocio,
          ciudad: nextCiudad,
          tipoEmprendimiento: nextTipo,
          onboardingCompleted: Boolean(nextNombre || nextNegocio || nextCiudad),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    }
  }
}

export function subscribeUserDatabase(
  uid: string,
  onReady: (dbState: KallpaDatabase) => void
): () => void {
  const state: {
    userLoaded: boolean;
    recordsLoaded: boolean;
    quotesLoaded: boolean;
    messagesLoaded: boolean;
    semanaLoaded: boolean;
    minkaLoaded: boolean;
    respiroLoaded: boolean;
    waLoaded: boolean;
    draftsLoaded: boolean;
    emprendedora: KallpaDatabase['emprendedora'];
    whatsappMeta: { accesoAutorizado: boolean; ultimoArchivo?: string };
    records: BusinessRecord[];
    quotes: SavedQuote[];
    messages: ChatMessage[];
    semana: SemanaDay[];
    minkaShifts: MinkaShift[];
    respiroHistory: RespiroCheckin[];
    mensajesClientes: WhatsAppClientMessage[];
    pendingConfirmation: PendingConfirmation | null;
    pendingQuoteDraft: PendingQuoteDraft | null;
  } = {
    userLoaded: false,
    recordsLoaded: false,
    quotesLoaded: false,
    messagesLoaded: false,
    semanaLoaded: false,
    minkaLoaded: false,
    respiroLoaded: false,
    waLoaded: false,
    draftsLoaded: false,
    emprendedora: {
      nombre: '',
      negocio: '',
      ciudad: '',
      regimenSugerido: 'Por definir según tus ventas',
      tipoEmprendimiento: 'comida',
      onboardingCompleted: false,
    },
    whatsappMeta: { accesoAutorizado: false },
    records: [],
    quotes: [],
    messages: [],
    semana: createEmptySemanaClient(),
    minkaShifts: [],
    respiroHistory: [],
    mensajesClientes: [],
    pendingConfirmation: null,
    pendingQuoteDraft: null,
  };

  const emitIfReady = () => {
    if (
      state.userLoaded &&
      state.recordsLoaded &&
      state.quotesLoaded &&
      state.messagesLoaded &&
      state.semanaLoaded &&
      state.minkaLoaded &&
      state.respiroLoaded &&
      state.waLoaded &&
      state.draftsLoaded
    ) {
      onReady({
        emprendedora: state.emprendedora,
        whatsapp: {
          accesoAutorizado: state.whatsappMeta.accesoAutorizado,
          ultimoArchivo: state.whatsappMeta.ultimoArchivo,
          mensajesClientes: state.mensajesClientes,
        },
        records: state.records,
        pendingConfirmation: state.pendingConfirmation,
        pendingQuoteDraft: state.pendingQuoteDraft,
        messages: state.messages,
        semana: state.semana,
        minkaShifts: state.minkaShifts,
        respiroHistory: state.respiroHistory,
        quotes: state.quotes,
        lastPipelineTrace: [],
      });
    }
  };

  const unsubs: Array<() => void> = [];

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          state.emprendedora = {
            nombre: String(d.nombre || ''),
            negocio: String(d.negocio || ''),
            ciudad: String(d.ciudad || ''),
            regimenSugerido: String(
              d.regimenSugerido || 'Por definir según tus ventas'
            ),
            tipoEmprendimiento: VALID_BUSINESS_TYPES.includes(
              d.tipoEmprendimiento
            )
              ? d.tipoEmprendimiento
              : 'comida',
            onboardingCompleted: Boolean(d.onboardingCompleted),
          };
          state.whatsappMeta = {
            accesoAutorizado: Boolean(d.whatsappAutorizado),
            ultimoArchivo:
              typeof d.ultimoArchivoWhatsapp === 'string'
                ? d.ultimoArchivoWhatsapp
                : undefined,
          };
        }
        state.userLoaded = true;
        emitIfReady();
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'records'), where('uid', '==', uid)),
      (snap) => {
        state.records = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              createdMs: toTimestampMs(d.createdAt),
              item: {
                id: docSnap.id,
                fechaISO: String(d.fechaISO || ''),
                hora: String(d.hora || ''),
                fuente: d.fuente,
                metodoPago: d.metodoPago,
                clienteNombre:
                  typeof d.clienteNombre === 'string'
                    ? d.clienteNombre
                    : undefined,
                producto: String(d.producto || ''),
                ventas: safeNum(d.ventas, 0),
                gastos: safeNum(d.gastos, 0),
                gananciaNeta: safeNum(d.gananciaNeta, 0),
                horasTrabajo: safeNum(d.horasTrabajo, 0),
                horasCuidado: safeNum(d.horasCuidado, 0),
                gananciaPorHora: safeNum(d.gananciaPorHora, 0),
                semaforo: d.semaforo,
                textoOriginal: String(d.textoOriginal || ''),
                notas: typeof d.notas === 'string' ? d.notas : undefined,
              } as BusinessRecord,
            };
          })
          .sort((a, b) => b.createdMs - a.createdMs)
          .map((x) => x.item);
        state.recordsLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/records`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'quotes'), where('uid', '==', uid)),
      (snap) => {
        state.quotes = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              createdMs: toTimestampMs(d.createdAt),
              item: {
                id: docSnap.id,
                fechaISO: String(d.fechaISO || ''),
                tipoEmprendimiento: d.tipoEmprendimiento,
                nombreProducto: String(d.nombreProducto || ''),
                unidadTrabajo: String(d.unidadTrabajo || 'unidad'),
                cantidadProducida: safeNum(d.cantidadProducida, 1),
                costoHoraTrabajo: safeNum(d.costoHoraTrabajo, 0),
                horasTrabajo: safeNum(d.horasTrabajo, 1),
                costoManoObra: safeNum(d.costoManoObra, 0),
                costoMateriales: safeNum(d.costoMateriales, 0),
                costoBaseTotal: safeNum(d.costoBaseTotal, 0),
                margenNegocioPct: safeNum(d.margenNegocioPct, 0),
                montoMargen: safeNum(d.montoMargen, 0),
                precioSugeridoTotal: safeNum(d.precioSugeridoTotal, 0),
                precioSugeridoPorUnidad: safeNum(d.precioSugeridoPorUnidad, 0),
                gananciaTotalConPrecioSugerido: safeNum(
                  d.gananciaTotalConPrecioSugerido,
                  0
                ),
                gananciaPorHoraEfectiva: safeNum(d.gananciaPorHoraEfectiva, 0),
                semaforo: d.semaforo,
                materiales: Array.isArray(d.materiales) ? d.materiales : [],
              } as SavedQuote,
            };
          })
          .sort((a, b) => b.createdMs - a.createdMs)
          .map((x) => x.item);
        state.quotesLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/quotes`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'messages'), where('uid', '==', uid)),
      (snap) => {
        state.messages = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              createdMs: toTimestampMs(d.createdAt),
              item: {
                id: docSnap.id,
                sender: d.sender === 'user' ? 'user' : 'kallpa',
                timestamp: String(d.timestamp || ''),
                inputType: d.inputType || 'text',
                text: String(d.text || ''),
                transcript:
                  typeof d.transcript === 'string' ? d.transcript : undefined,
                audioDurationSec:
                  typeof d.audioDurationSec === 'number'
                    ? d.audioDurationSec
                    : undefined,
                buttons: Array.isArray(d.buttons) ? d.buttons : undefined,
                semaforoBadge:
                  d.semaforoBadge && typeof d.semaforoBadge === 'object'
                    ? d.semaforoBadge
                    : undefined,
              } as ChatMessage,
            };
          })
          .sort((a, b) => {
            if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
            if (a.item.id === 'msg-welcome-1') return -1;
            if (b.item.id === 'msg-welcome-1') return 1;
            if (a.item.sender !== b.item.sender) {
              return a.item.sender === 'user' ? -1 : 1;
            }
            return a.item.id.localeCompare(b.item.id);
          })
          .map((x) => x.item);
        state.messagesLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/messages`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'semana'), where('uid', '==', uid)),
      (snap) => {
        const docs = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              orderIndex: safeNum(d.orderIndex, 0),
              day: {
                dia: String(d.dia || ''),
                fechaLabel: String(d.fechaLabel || ''),
                bloques: {
                  manana: VALID_CATEGORIES.includes(d.manana)
                    ? d.manana
                    : 'vacio',
                  tarde: VALID_CATEGORIES.includes(d.tarde)
                    ? d.tarde
                    : 'vacio',
                  noche: VALID_CATEGORIES.includes(d.noche)
                    ? d.noche
                    : 'vacio',
                },
              } as SemanaDay,
            };
          })
          .sort((a, b) => a.orderIndex - b.orderIndex)
          .map((x) => x.day);

        state.semana = docs.length === 7 ? docs : createEmptySemanaClient();
        state.semanaLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/semana`)
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'minkaShifts'),
        where('uid', '==', uid)
      ),
      (snap) => {
        state.minkaShifts = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              createdMs: toTimestampMs(d.createdAt),
              item: {
                id: docSnap.id,
                vecina: String(d.vecina || ''),
                zona: String(d.zona || ''),
                dia: String(d.dia || ''),
                horario: String(d.horario || ''),
                horas: safeNum(d.horas, 1),
                tipo: d.tipo === 'solicita' ? 'solicita' : 'ofrece',
                estado: d.estado === 'reservado' ? 'reservado' : 'disponible',
              } as MinkaShift,
            };
          })
          .sort((a, b) => b.createdMs - a.createdMs)
          .map((x) => x.item);
        state.minkaLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.LIST,
          `users/${uid}/minkaShifts`
        )
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'respiroHistory'),
        where('uid', '==', uid)
      ),
      (snap) => {
        state.respiroHistory = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              createdMs: toTimestampMs(d.createdAt),
              item: {
                id: docSnap.id,
                fechaISO: String(d.fechaISO || ''),
                animo:
                  d.animo === 'agotada' || d.animo === 'cansada'
                    ? d.animo
                    : 'bien',
                horasCuidado: safeNum(d.horasCuidado, 0),
                sugerencia: String(d.sugerencia || ''),
              } as RespiroCheckin,
            };
          })
          .sort((a, b) => b.createdMs - a.createdMs)
          .map((x) => x.item);
        state.respiroLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.LIST,
          `users/${uid}/respiroHistory`
        )
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'users', uid, 'whatsappMessages'),
        where('uid', '==', uid)
      ),
      (snap) => {
        state.mensajesClientes = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              createdMs: toTimestampMs(d.createdAt),
              item: {
                id: docSnap.id,
                fechaTexto: String(d.fechaTexto || ''),
                horaTexto: String(d.horaTexto || ''),
                fechaISO: String(d.fechaISO || ''),
                usuario: String(d.usuario || ''),
                mensaje: String(d.mensaje || ''),
                esTransferencia: Boolean(d.esTransferencia),
                montoDetectado: safeNum(d.montoDetectado, 0),
                medioTransferencia:
                  typeof d.medioTransferencia === 'string'
                    ? d.medioTransferencia
                    : undefined,
                agregadoAIngresos: Boolean(d.agregadoAIngresos),
              } as WhatsAppClientMessage,
            };
          })
          .sort((a, b) => b.createdMs - a.createdMs)
          .map((x) => x.item);
        state.waLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.LIST,
          `users/${uid}/whatsappMessages`
        )
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid, 'drafts', 'state'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          state.pendingConfirmation =
            d.hasPendingConfirmation && d.pendingConfirmationJson
              ? (d.pendingConfirmationJson as PendingConfirmation)
              : null;
          state.pendingQuoteDraft =
            d.hasPendingQuoteDraft && d.pendingQuoteDraftJson
              ? (d.pendingQuoteDraftJson as PendingQuoteDraft)
              : null;
        } else {
          state.pendingConfirmation = null;
          state.pendingQuoteDraft = null;
        }
        state.draftsLoaded = true;
        emitIfReady();
      },
      (err) =>
        handleFirestoreError(
          err,
          OperationType.GET,
          `users/${uid}/drafts/state`
        )
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function persistChatTurnToFirestore(
  uid: string,
  payload: ChatTurnMutationPayload
): Promise<void> {
  const batch = writeBatch(db);

  const userMsgId = toSafeId(payload.userMessage.id, 'msg-u');
  const replyMsgId = toSafeId(payload.replyMessage.id, 'msg-k');

  batch.set(
    doc(db, 'users', uid, 'messages', userMsgId),
    buildChatMessagePayload(uid, payload.userMessage)
  );
  batch.set(
    doc(db, 'users', uid, 'messages', replyMsgId),
    buildChatMessagePayload(uid, payload.replyMessage)
  );

  if (payload.addedRecord) {
    const recId = toSafeId(payload.addedRecord.id, 'rec');
    batch.set(
      doc(db, 'users', uid, 'records', recId),
      buildRecordPayload(uid, payload.addedRecord)
    );
  }

  if (payload.addedQuote) {
    const quoteId = toSafeId(payload.addedQuote.id, 'quote');
    batch.set(
      doc(db, 'users', uid, 'quotes', quoteId),
      buildQuotePayload(uid, payload.addedQuote)
    );
  }

  if (payload.addedRespiro) {
    const respId = toSafeId(payload.addedRespiro.id, 'resp');
    batch.set(doc(db, 'users', uid, 'respiroHistory', respId), {
      uid,
      fechaISO: clampFechaISO(payload.addedRespiro.fechaISO),
      animo: payload.addedRespiro.animo,
      horasCuidado: Math.max(0, safeNum(payload.addedRespiro.horasCuidado, 0)),
      sugerencia: String(payload.addedRespiro.sugerencia || '').slice(0, 300),
      createdAt: serverTimestamp(),
    });
  }

  if (payload.changedSemanaDay) {
    const dayIndex = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].indexOf(
      payload.changedSemanaDay.dia
    );
    if (dayIndex >= 0) {
      batch.update(doc(db, 'users', uid, 'semana', `day-${dayIndex}`), {
        manana: payload.changedSemanaDay.bloques.manana,
        tarde: payload.changedSemanaDay.bloques.tarde,
        noche: payload.changedSemanaDay.bloques.noche,
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (payload.profileUpdated && payload.updatedProfile) {
    batch.update(doc(db, 'users', uid), {
      nombre: payload.updatedProfile.nombre.trim().slice(0, 60),
      negocio: payload.updatedProfile.negocio.trim().slice(0, 80),
      ciudad: payload.updatedProfile.ciudad.trim().slice(0, 60),
      tipoEmprendimiento: payload.updatedProfile.tipoEmprendimiento,
      regimenSugerido: payload.updatedProfile.regimenSugerido
        .trim()
        .slice(0, 100),
      onboardingCompleted: Boolean(payload.updatedProfile.onboardingCompleted),
      updatedAt: serverTimestamp(),
    });
  }

  if (payload.draftsChanged) {
    batch.set(
      doc(db, 'users', uid, 'drafts', 'state'),
      buildDraftPayload(
        uid,
        payload.pendingConfirmation,
        payload.pendingQuoteDraft
      )
    );
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function resetChatConversationInFirestore(
  uid: string
): Promise<void> {
  const messagesCol = collection(db, 'users', uid, 'messages');
  let snap;
  try {
    snap = await getDocs(query(messagesCol, where('uid', '==', uid)));
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.LIST,
      `users/${uid}/messages`
    );
  }

  const batch = writeBatch(db);
  snap.docs.forEach((docSnap) => {
    batch.delete(docSnap.ref);
  });

  const welcome = createWelcomeMessage();
  batch.set(
    doc(db, 'users', uid, 'messages', welcome.id),
    buildChatMessagePayload(uid, welcome)
  );
  batch.set(
    doc(db, 'users', uid, 'drafts', 'state'),
    buildDraftPayload(uid, null, null)
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/messages`);
  }
}

export async function saveProfileToFirestore(
  uid: string,
  profile: { nombre: string; negocio: string; ciudad: string }
): Promise<void> {
  const nombre = profile.nombre.trim().slice(0, 60);
  const negocio = profile.negocio.trim().slice(0, 80);
  const ciudad = profile.ciudad.trim().slice(0, 60);

  try {
    await updateDoc(doc(db, 'users', uid), {
      nombre,
      negocio,
      ciudad,
      onboardingCompleted: Boolean(nombre || negocio || ciudad),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function saveQuoteToFirestore(
  uid: string,
  quote: SavedQuote
): Promise<void> {
  const quoteId = toSafeId(quote.id, 'quote');
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'users', uid, 'quotes', quoteId),
    buildQuotePayload(uid, quote)
  );
  batch.update(doc(db, 'users', uid), {
    tipoEmprendimiento: quote.tipoEmprendimiento,
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/quotes`);
  }
}

export async function deleteQuoteFromFirestore(
  uid: string,
  quoteId: string
): Promise<void> {
  const safeId = toSafeId(quoteId, 'quote');
  try {
    await deleteDoc(doc(db, 'users', uid, 'quotes', safeId));
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.DELETE,
      `users/${uid}/quotes/${safeId}`
    );
  }
}

export async function deleteRecordFromFirestore(
  uid: string,
  recordId: string
): Promise<void> {
  const safeId = toSafeId(recordId, 'rec');
  try {
    await deleteDoc(doc(db, 'users', uid, 'records', safeId));
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.DELETE,
      `users/${uid}/records/${safeId}`
    );
  }
}

export async function toggleSemanaDayInFirestore(
  uid: string,
  semana: SemanaDay[],
  dia: string,
  slot: 'manana' | 'tarde' | 'noche',
  category?: BlockCategory
): Promise<void> {
  const idx = semana.findIndex((d) => d.dia === dia);
  if (idx < 0) return;
  const current = semana[idx].bloques[slot];
  const nextCat: BlockCategory =
    category && VALID_CATEGORIES.includes(category)
      ? category
      : VALID_CATEGORIES[
          (VALID_CATEGORIES.indexOf(current) + 1) % VALID_CATEGORIES.length
        ];

  const updatedBloques = {
    ...semana[idx].bloques,
    [slot]: nextCat,
  };

  try {
    await updateDoc(doc(db, 'users', uid, 'semana', `day-${idx}`), {
      manana: updatedBloques.manana,
      tarde: updatedBloques.tarde,
      noche: updatedBloques.noche,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `users/${uid}/semana/day-${idx}`
    );
  }
}

export async function replaceSemanaInFirestore(
  uid: string,
  days: SemanaDay[]
): Promise<void> {
  const batch = writeBatch(db);
  days.forEach((day, idx) => {
    batch.set(doc(db, 'users', uid, 'semana', `day-${idx}`), {
      uid,
      orderIndex: idx,
      dia: day.dia,
      fechaLabel: day.fechaLabel,
      manana: day.bloques.manana,
      tarde: day.bloques.tarde,
      noche: day.bloques.noche,
      updatedAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/semana`);
  }
}

export async function createMinkaShiftInFirestore(
  uid: string,
  payload: {
    vecina: string;
    zona: string;
    dia: string;
    horario: string;
    horas: number;
    tipo: 'ofrece' | 'solicita';
  }
): Promise<void> {
  const shiftId = `minka-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  try {
    await setDoc(doc(db, 'users', uid, 'minkaShifts', shiftId), {
      uid,
      vecina: payload.vecina.trim().slice(0, 60),
      zona: (payload.zona.trim() || 'Zona local').slice(0, 60),
      dia: payload.dia.trim().slice(0, 20),
      horario: payload.horario.trim().slice(0, 30),
      horas: Math.max(0.5, Math.min(24, payload.horas)),
      tipo: payload.tipo,
      estado: 'disponible',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.CREATE,
      `users/${uid}/minkaShifts/${shiftId}`
    );
  }
}

export async function toggleMinkaShiftInFirestore(
  uid: string,
  shift: MinkaShift
): Promise<void> {
  const safeId = toSafeId(shift.id, 'minka');
  const nextEstado =
    shift.estado === 'disponible' ? 'reservado' : 'disponible';
  try {
    await updateDoc(doc(db, 'users', uid, 'minkaShifts', safeId), {
      estado: nextEstado,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `users/${uid}/minkaShifts/${safeId}`
    );
  }
}

export async function deleteMinkaShiftFromFirestore(
  uid: string,
  shiftId: string
): Promise<void> {
  const safeId = toSafeId(shiftId, 'minka');
  try {
    await deleteDoc(doc(db, 'users', uid, 'minkaShifts', safeId));
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.DELETE,
      `users/${uid}/minkaShifts/${safeId}`
    );
  }
}

export async function setWhatsappAuthInFirestore(
  uid: string,
  authorized: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      whatsappAutorizado: authorized,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function saveWhatsappImportToFirestore(
  uid: string,
  fileName: string,
  newMessages: WhatsAppClientMessage[],
  newTransferRecords: BusinessRecord[]
): Promise<void> {
  const batch = writeBatch(db);

  newMessages.forEach((msg, idx) => {
    const msgId = toSafeId(`${msg.id}-${idx}`, 'wa');
    const payload: Record<string, unknown> = {
      uid,
      fechaTexto: (msg.fechaTexto || '').slice(0, 20),
      horaTexto: (msg.horaTexto || '').slice(0, 10),
      fechaISO: clampFechaISO(msg.fechaISO),
      usuario: (msg.usuario || '').slice(0, 80),
      mensaje: (msg.mensaje || '').slice(0, 1500),
      esTransferencia: Boolean(msg.esTransferencia),
      montoDetectado: Math.max(0, safeNum(msg.montoDetectado, 0)),
      agregadoAIngresos: Boolean(msg.agregadoAIngresos),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof msg.medioTransferencia === 'string' && msg.medioTransferencia) {
      payload.medioTransferencia = msg.medioTransferencia.slice(0, 40);
    }
    batch.set(doc(db, 'users', uid, 'whatsappMessages', msgId), payload);
  });

  newTransferRecords.forEach((rec, idx) => {
    const recId = toSafeId(`${rec.id}-${idx}`, 'rec-wa');
    batch.set(
      doc(db, 'users', uid, 'records', recId),
      buildRecordPayload(uid, rec)
    );
  });

  batch.update(doc(db, 'users', uid), {
    whatsappAutorizado: true,
    ultimoArchivoWhatsapp: fileName.slice(0, 120),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `users/${uid}/whatsappMessages`
    );
  }
}

export async function syncWhatsappTransferInFirestore(
  uid: string,
  msg: WhatsAppClientMessage,
  concept: string
): Promise<void> {
  if (msg.agregadoAIngresos || msg.montoDetectado <= 0) return;

  const batch = writeBatch(db);
  const recId = `rec-wa-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const newRec: BusinessRecord = {
    id: recId,
    fechaISO: clampFechaISO(msg.fechaISO),
    hora: clampHora(msg.horaTexto),
    fuente: 'whatsapp_txt',
    metodoPago: 'transferencia',
    clienteNombre: msg.usuario,
    producto: concept,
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

  batch.set(
    doc(db, 'users', uid, 'records', recId),
    buildRecordPayload(uid, newRec)
  );
  batch.update(
    doc(db, 'users', uid, 'whatsappMessages', toSafeId(msg.id, 'wa')),
    {
      agregadoAIngresos: true,
      updatedAt: serverTimestamp(),
    }
  );

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `users/${uid}/whatsappMessages/${msg.id}`
    );
  }
}

export async function clearWhatsappMessagesInFirestore(
  uid: string
): Promise<void> {
  const waCol = collection(db, 'users', uid, 'whatsappMessages');
  let snap;
  try {
    snap = await getDocs(query(waCol, where('uid', '==', uid)));
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.LIST,
      `users/${uid}/whatsappMessages`
    );
  }

  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.DELETE,
      `users/${uid}/whatsappMessages`
    );
  }
}
