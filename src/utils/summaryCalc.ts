import type {
  BusinessRecord,
  DashboardSummary,
  KallpaDatabase,
  ProductSummary,
  SemaforoNivel,
  SemanaDay,
  WhatsAppClientMessage,
} from '../types/kallpa';

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getTodayDateISOClient(offsetDays = 0): string {
  const now = new Date();
  now.setDate(now.getDate() + offsetDays);
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function computeSemaforo(gananciaPorHora: number): SemaforoNivel {
  if (gananciaPorHora >= 12) return 'verde';
  if (gananciaPorHora >= 6) return 'ambar';
  return 'rojo';
}

function aggregateRecordsClient(records: BusinessRecord[]) {
  const ventas = round2(records.reduce((acc, r) => acc + r.ventas, 0));
  const gastos = round2(records.reduce((acc, r) => acc + r.gastos, 0));
  const gananciaNeta = round2(ventas - gastos);
  const horasTrabajo = round2(
    records.reduce((acc, r) => acc + r.horasTrabajo, 0)
  );
  const horasCuidado = round2(
    records.reduce((acc, r) => acc + r.horasCuidado, 0)
  );
  const gananciaPorHora =
    horasTrabajo > 0 ? round2(gananciaNeta / horasTrabajo) : 0;
  const semaforo = computeSemaforo(gananciaPorHora);

  return {
    ventas,
    gastos,
    gananciaNeta,
    horasTrabajo,
    horasCuidado,
    gananciaPorHora,
    semaforo,
    registrosCount: records.length,
  };
}

function aggregateProductsClient(records: BusinessRecord[]): ProductSummary[] {
  const productMap = new Map<string, BusinessRecord[]>();
  for (const r of records) {
    const key = r.producto.trim() || 'Producto general';
    const list = productMap.get(key) ?? [];
    list.push(r);
    productMap.set(key, list);
  }

  return Array.from(productMap.entries())
    .map(([producto, recs]) => {
      const agg = aggregateRecordsClient(recs);
      return {
        producto,
        registros: recs.length,
        ventasTotales: agg.ventas,
        gastosTotales: agg.gastos,
        gananciaNetaTotal: agg.gananciaNeta,
        horasTotales: agg.horasTrabajo,
        gananciaPorHora: agg.gananciaPorHora,
        semaforo: agg.semaforo,
      };
    })
    .sort((a, b) => b.gananciaPorHora - a.gananciaPorHora);
}

function countRestHoursInWeekClient(semana: SemanaDay[]): number {
  const descansoBlocks = semana.reduce((count, day) => {
    let c = 0;
    if (day.bloques.manana === 'descanso') c += 1;
    if (day.bloques.tarde === 'descanso') c += 1;
    if (day.bloques.noche === 'descanso') c += 1;
    return count + c;
  }, 0);
  return round2(descansoBlocks * 1.5);
}

export function computeDashboardSummary(db: KallpaDatabase): DashboardSummary {
  const fechaHoy = getTodayDateISOClient(0);
  const weekStartISO = getTodayDateISOClient(-6);

  const todayRecords = db.records.filter((r) => r.fechaISO === fechaHoy);
  const weekRecords = db.records.filter((r) => r.fechaISO >= weekStartISO);

  const hoy = aggregateRecordsClient(todayRecords);
  const weekStats = aggregateRecordsClient(weekRecords);
  const productos = aggregateProductsClient(db.records);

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
      horasRecuperadasEstimadas: countRestHoursInWeekClient(db.semana),
    },
    productos,
    mejorProducto,
    peorProducto,
    bancoHorasMinka,
  };
}

export function downloadWhatsAppClientTxt(
  messages: WhatsAppClientMessage[],
  fechaHoy: string
): void {
  const clientOnly = messages.filter((m) =>
    m.usuario
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .includes('cliente')
  );
  const content =
    clientOnly.length === 0
      ? '# No hay mensajes exportados de usuarios con la palabra "cliente".\n'
      : clientOnly
          .map(
            (m) =>
              `${m.fechaTexto}, ${m.horaTexto} - ${m.usuario}: ${m.mensaje}${
                m.esTransferencia
                  ? ` [${m.medioTransferencia || 'Transferencia'}: S/ ${m.montoDetectado.toFixed(2)}]`
                  : ''
              }`
          )
          .join('\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `whatsapp-clientes-${fechaHoy}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

export function extractConceptFromTransferClient(
  mensaje: string,
  usuario: string
): string {
  const clean = mensaje.replace(/\s+/g, ' ').trim();
  const conceptMatch = clean.match(
    /(?:por\s+(?:el|la|los|las|un|una)?\s*|de\s+(?:el|la|un|una)?\s*)([a-záéíóúñ\s]{3,45})(?:[.,!?\n]|$)/i
  );
  if (conceptMatch) {
    const candidate = conceptMatch[1]
      .replace(
        /\b(?:soles?|s\/|yape|plin|transferencia|bcp|bbva|interbank|hoy|ya)\b/gi,
        ''
      )
      .trim();
    if (candidate.length >= 3) {
      return `${candidate.charAt(0).toUpperCase()}${candidate.slice(1)} (${usuario})`;
    }
  }
  return `Pago transferencia · ${usuario}`;
}
