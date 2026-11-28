import fs from 'fs';
import path from 'path';
import type {
  BusinessRecord,
  DashboardSummary,
  KallpaDatabase,
  SemanaDay,
} from '../src/types/kallpa.ts';
import {
  aggregateProducts,
  aggregateRecords,
  round2,
} from './financeMath.ts';
import { countRestHoursInWeek } from './careRules.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'kallpa-db.json');

let cachedSummary: DashboardSummary | null = null;
let cachedVersionKey = '';

export function getTodayDateISO(offsetDays = 0): string {
  const now = new Date();
  now.setDate(now.getDate() + offsetDays);
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function queryRecordsByDateRange(
  records: BusinessRecord[],
  startISO: string,
  endISO?: string
): BusinessRecord[] {
  return records.filter((r) => {
    if (r.fechaISO < startISO) return false;
    if (endISO && r.fechaISO > endISO) return false;
    return true;
  });
}

export function createEmptySemana(): SemanaDay[] {
  const dias = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  return dias.map((dia, idx) => ({
    dia,
    fechaLabel: `Día ${idx + 1}`,
    bloques: { manana: 'vacio', tarde: 'vacio', noche: 'vacio' },
  }));
}

export function createSuggestedSemana(): SemanaDay[] {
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

export function createInitialDatabase(): KallpaDatabase {
  return {
    emprendedora: {
      nombre: '',
      negocio: '',
      ciudad: '',
      regimenSugerido: 'Por definir según tus ventas',
      tipoEmprendimiento: 'comida',
      onboardingCompleted: false,
    },
    whatsapp: {
      accesoAutorizado: false,
      mensajesClientes: [],
    },
    records: [],
    pendingConfirmation: null,
    pendingQuoteDraft: null,
    messages: [
      {
        id: 'msg-welcome-1',
        sender: 'kallpa',
        timestamp: '09:00',
        inputType: 'text',
        text:
          '¡Hola! Soy Kallpa, tu asistente para cuidar tu negocio y tu tiempo en familia.\n' +
          'Antes de empezar, cuéntame una sola vez:\n' +
          '1) ¿Cómo te llamas?\n' +
          '2) ¿Cómo se llama tu negocio?\n' +
          '3) ¿De dónde es tu negocio (distrito o ciudad)?\n\n' +
          'Luego puedes dictarme pagos en efectivo por voz (ej. "Pago de arreglo floral 85 soles en efectivo"), enviarme fotos/recetas o conectar tus chats de WhatsApp (.txt) para detectar transferencias.',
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
      },
    ],
    semana: createEmptySemana(),
    minkaShifts: [],
    respiroHistory: [],
    quotes: [],
    lastPipelineTrace: [],
  };
}

export function invalidateSummaryCache(): void {
  cachedSummary = null;
  cachedVersionKey = '';
}

export function computeSummary(db: KallpaDatabase): DashboardSummary {
  const fechaHoy = getTodayDateISO(0);
  const todayRecords = queryRecordsByDateRange(db.records, fechaHoy, fechaHoy);
  const weekStartISO = getTodayDateISO(-6);
  const weekRecords = queryRecordsByDateRange(db.records, weekStartISO);

  const hoy = aggregateRecords(todayRecords);
  const weekStats = aggregateRecords(weekRecords);
  const productos = aggregateProducts(db.records);

  const mejorProducto = productos.length > 0 ? productos[0] : null;
  const peorProducto =
    productos.length > 1 ? productos[productos.length - 1] : null;

  const bancoHorasMinka = round2(
    db.minkaShifts
      .filter((s) => s.estado === 'reservado' || s.tipo === 'ofrece')
      .reduce((acc, s) => acc + (s.tipo === 'ofrece' ? s.horas : 0), 0)
  );

  return {
    fechaHoy,
    hoy,
    semana: {
      ...weekStats,
      horasRecuperadasEstimadas: countRestHoursInWeek(db),
    },
    productos,
    mejorProducto,
    peorProducto,
    bancoHorasMinka,
  };
}

export function getCachedSummary(db: KallpaDatabase): DashboardSummary {
  const fechaHoy = getTodayDateISO(0);
  const versionKey = `${fechaHoy}|${db.records.length}|${db.records[0]?.id ?? ''}|${db.semana.map((d) => `${d.bloques.manana[0]}${d.bloques.tarde[0]}${d.bloques.noche[0]}`).join('')}|${db.minkaShifts.map((s) => s.estado[0]).join('')}`;

  if (cachedSummary && cachedVersionKey === versionKey) {
    return cachedSummary;
  }

  cachedSummary = computeSummary(db);
  cachedVersionKey = versionKey;

  return cachedSummary;
}

export function readDatabase(): KallpaDatabase {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_PATH)) {
      const initial = createInitialDatabase();
      writeDatabase(initial);
      return initial;
    }
    const raw = fs.readFileSync(DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as KallpaDatabase;
    if (!Array.isArray(parsed.quotes)) parsed.quotes = [];
    if (!Array.isArray(parsed.records)) parsed.records = [];
    if (!Array.isArray(parsed.minkaShifts)) parsed.minkaShifts = [];
    if (!Array.isArray(parsed.respiroHistory)) parsed.respiroHistory = [];
    if (parsed.pendingQuoteDraft === undefined) parsed.pendingQuoteDraft = null;
    if (!parsed.emprendedora.tipoEmprendimiento) {
      parsed.emprendedora.tipoEmprendimiento = 'comida';
    }
    if (typeof parsed.emprendedora.onboardingCompleted !== 'boolean') {
      parsed.emprendedora.onboardingCompleted = Boolean(
        parsed.emprendedora.nombre ||
          parsed.emprendedora.negocio ||
          parsed.emprendedora.ciudad
      );
    }
    if (!parsed.whatsapp || typeof parsed.whatsapp !== 'object') {
      parsed.whatsapp = {
        accesoAutorizado: false,
        mensajesClientes: [],
      };
    }
    if (!Array.isArray(parsed.whatsapp.mensajesClientes)) {
      parsed.whatsapp.mensajesClientes = [];
    }
    return parsed;
  } catch {
    const initial = createInitialDatabase();
    writeDatabase(initial);
    return initial;
  }
}

export function writeDatabase(db: KallpaDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tempPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tempPath, DB_PATH);
  invalidateSummaryCache();
}

export function resetDatabase(): KallpaDatabase {
  const initial = createInitialDatabase();
  writeDatabase(initial);
  return initial;
}
