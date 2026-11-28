import type {
  BusinessRecord,
  PricingCalculationRequest,
  PricingCalculationResult,
  ProductSummary,
  SemaforoNivel,
} from '../src/types/kallpa.ts';

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function sanitizeNonNegative(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return round2(Math.max(0, value));
}

export function calculateNetProfit(ventas: number, gastos: number): number {
  return round2(sanitizeNonNegative(ventas) - sanitizeNonNegative(gastos));
}

export function calculateHourlyRate(
  gananciaNeta: number,
  horasTrabajo: number
): number {
  const safeHours = sanitizeNonNegative(horasTrabajo);
  if (safeHours <= 0) return 0;
  return round2(gananciaNeta / safeHours);
}

export function computeSemaforo(gananciaPorHora: number): SemaforoNivel {
  if (gananciaPorHora >= 12) return 'verde';
  if (gananciaPorHora >= 6) return 'ambar';
  return 'rojo';
}

export function getSemaforoMeta(nivel: SemaforoNivel): {
  icon: string;
  label: string;
  frase: string;
} {
  if (nivel === 'verde') {
    return {
      icon: '🟢',
      label: 'Semáforo Verde (Alta)',
      frase: 'Vas muy bien: tu hora rinde por encima de S/ 12.',
    };
  }
  if (nivel === 'ambar') {
    return {
      icon: '🟡',
      label: 'Semáforo Ámbar (Media)',
      frase:
        'Puedes mejorar revisando costos o priorizando tu producto más rentable.',
    };
  }
  return {
    icon: '🔴',
    label: 'Semáforo Rojo (Baja)',
    frase:
      'Tu ganancia por hora está baja; conviene ajustar precio o reducir horas en este producto.',
  };
}

export interface ValidatedBusinessInput {
  producto: string;
  ventas: number;
  gastos: number;
  horasTrabajo: number;
  horasCuidado: number;
  gananciaNeta: number;
  gananciaPorHora: number;
  semaforo: SemaforoNivel;
  valid: boolean;
  reason?: string;
}

export function validateAndComputeBusinessRecord(raw: {
  producto?: unknown;
  ventas?: unknown;
  gastos?: unknown;
  horasTrabajo?: unknown;
  horasCuidado?: unknown;
  allowZeroHours?: boolean;
}): ValidatedBusinessInput {
  const producto =
    typeof raw.producto === 'string' && raw.producto.trim()
      ? raw.producto.trim().slice(0, 80)
      : 'Ventas del día';
  const ventas = sanitizeNonNegative(raw.ventas);
  const gastos = sanitizeNonNegative(raw.gastos);
  const horasTrabajo = sanitizeNonNegative(raw.horasTrabajo);
  const horasCuidado = sanitizeNonNegative(raw.horasCuidado);

  if (ventas === 0 && gastos === 0 && horasTrabajo === 0) {
    return {
      producto,
      ventas: 0,
      gastos: 0,
      horasTrabajo: 0,
      horasCuidado,
      gananciaNeta: 0,
      gananciaPorHora: 0,
      semaforo: 'rojo',
      valid: false,
      reason: 'Faltan montos de venta o ingreso.',
    };
  }

  if (horasTrabajo <= 0) {
    if (raw.allowZeroHours && ventas > 0) {
      const gananciaNeta = calculateNetProfit(ventas, gastos);
      return {
        producto,
        ventas,
        gastos,
        horasTrabajo: 0,
        horasCuidado,
        gananciaNeta,
        gananciaPorHora: 0,
        semaforo: 'verde',
        valid: true,
      };
    }
    return {
      producto,
      ventas,
      gastos,
      horasTrabajo: 0,
      horasCuidado,
      gananciaNeta: calculateNetProfit(ventas, gastos),
      gananciaPorHora: 0,
      semaforo: 'rojo',
      valid: false,
      reason:
        'Indica cuántas horas trabajaste (mayor a 0) para calcular tu ganancia por hora.',
    };
  }

  const gananciaNeta = calculateNetProfit(ventas, gastos);
  const gananciaPorHora = calculateHourlyRate(gananciaNeta, horasTrabajo);
  const semaforo = computeSemaforo(gananciaPorHora);

  return {
    producto,
    ventas,
    gastos,
    horasTrabajo,
    horasCuidado,
    gananciaNeta,
    gananciaPorHora,
    semaforo,
    valid: true,
  };
}

export function calculateProductPricing(
  req: PricingCalculationRequest
): PricingCalculationResult {
  const costoHoraTrabajo = sanitizeNonNegative(req.costoHoraTrabajo);
  const horasTrabajo = Math.max(0.25, sanitizeNonNegative(req.horasTrabajo));
  const cantidadProducida = Math.max(
    0.1,
    sanitizeNonNegative(req.cantidadProducida)
  );
  const margenNegocioPct = Math.min(
    200,
    sanitizeNonNegative(req.margenNegocioPct)
  );

  const costoMateriales = round2(
    (req.materiales ?? []).reduce(
      (sum, item) => sum + sanitizeNonNegative(item.costo),
      0
    )
  );
  const costoManoObra = round2(costoHoraTrabajo * horasTrabajo);
  const costoBaseTotal = round2(costoMateriales + costoManoObra);
  const montoMargen = round2(costoBaseTotal * (margenNegocioPct / 100));
  const precioSugeridoTotal = round2(costoBaseTotal + montoMargen);
  const precioSugeridoPorUnidad = round2(
    precioSugeridoTotal / cantidadProducida
  );

  const gananciaTotalConPrecioSugerido = round2(
    precioSugeridoTotal - costoMateriales
  );
  const gananciaPorHoraEfectiva = calculateHourlyRate(
    gananciaTotalConPrecioSugerido,
    horasTrabajo
  );

  return {
    tipoEmprendimiento: req.tipoEmprendimiento,
    nombreProducto:
      (req.nombreProducto || 'Producto').trim().slice(0, 80) || 'Producto',
    unidadTrabajo: (req.unidadTrabajo || 'unidad').trim().slice(0, 40),
    cantidadProducida,
    costoHoraTrabajo,
    horasTrabajo,
    costoManoObra,
    costoMateriales,
    costoBaseTotal,
    margenNegocioPct,
    montoMargen,
    precioSugeridoTotal,
    precioSugeridoPorUnidad,
    gananciaTotalConPrecioSugerido,
    gananciaPorHoraEfectiva,
    semaforo: computeSemaforo(gananciaPorHoraEfectiva),
  };
}

export interface PeriodAggregate {
  ventas: number;
  gastos: number;
  gananciaNeta: number;
  horasTrabajo: number;
  horasCuidado: number;
  gananciaPorHora: number;
  semaforo: SemaforoNivel;
  registrosCount: number;
}

export function aggregateRecords(records: BusinessRecord[]): PeriodAggregate {
  const ventas = round2(records.reduce((acc, r) => acc + r.ventas, 0));
  const gastos = round2(records.reduce((acc, r) => acc + r.gastos, 0));
  const gananciaNeta = round2(ventas - gastos);
  const horasTrabajo = round2(
    records.reduce((acc, r) => acc + r.horasTrabajo, 0)
  );
  const horasCuidado = round2(
    records.reduce((acc, r) => acc + r.horasCuidado, 0)
  );
  const gananciaPorHora = calculateHourlyRate(gananciaNeta, horasTrabajo);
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

export function aggregateProducts(records: BusinessRecord[]): ProductSummary[] {
  const productMap = new Map<string, BusinessRecord[]>();
  for (const r of records) {
    const key = r.producto.trim() || 'Producto general';
    const list = productMap.get(key) ?? [];
    list.push(r);
    productMap.set(key, list);
  }

  return Array.from(productMap.entries())
    .map(([producto, recs]) => {
      const agg = aggregateRecords(recs);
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
