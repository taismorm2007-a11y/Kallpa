import type {
  BusinessRecord,
  DashboardSummary,
  PendingConfirmation,
  QuickButton,
} from '../src/types/kallpa.ts';
import { getSemaforoMeta } from './financeMath.ts';

export function formatRegistroReply(
  record: BusinessRecord,
  readConfirmationNeeded: boolean,
  respiroMsg: string | null
): { text: string; buttons: QuickButton[] } {
  const meta = getSemaforoMeta(record.semaforo);
  const readLine = readConfirmationNeeded
    ? `Entendí (${record.producto}): ventas S/ ${record.ventas.toFixed(2)}, gastos S/ ${record.gastos.toFixed(2)}, ${record.horasTrabajo} h de trabajo${record.horasCuidado > 0 ? ` y ${record.horasCuidado} h de cuidado` : ''}.\n`
    : `Registrado (${record.producto}): ventas S/ ${record.ventas.toFixed(2)}, gastos S/ ${record.gastos.toFixed(2)} en ${record.horasTrabajo} h.\n`;

  const text =
    readLine +
    `Ganaste S/ ${record.gananciaNeta.toFixed(2)} netos (S/ ${record.gananciaPorHora.toFixed(2)} por hora).\n` +
    `${meta.icon} ${meta.label}. ${meta.frase}` +
    (respiroMsg ? `\n\n${respiroMsg}` : '');

  const buttons: QuickButton[] = [
    {
      id: 'b-prod',
      label: '¿Qué conviene vender más?',
      payload: '¿Qué producto me conviene vender más?',
    },
    {
      id: 'b-sem',
      label: '¿Cómo voy en la semana?',
      payload: '¿Estoy ganando en la semana?',
    },
    {
      id: 'b-desc',
      label: 'Hoy descanso',
      payload: 'Mañana descanso en mi semana',
    },
  ];

  return { text, buttons };
}

export function formatIngresoDirectoReply(
  record: BusinessRecord,
  totalIngresosHoy: number
): { text: string; buttons: QuickButton[] } {
  const metodoLabel =
    record.metodoPago === 'transferencia' ? 'por transferencia' : 'en efectivo';
  const icon = record.metodoPago === 'transferencia' ? '📲' : '💵';

  const text =
    `${icon} Añadido a tu lista de ingresos (${metodoLabel}):\n` +
    `• Pedido / concepto: ${record.producto}\n` +
    `• Monto recibido: S/ ${record.ventas.toFixed(2)}\n` +
    (record.horasTrabajo > 0
      ? `• Ganancia por hora: S/ ${record.gananciaPorHora.toFixed(2)}/h\n`
      : '') +
    `Hoy acumulas S/ ${totalIngresosHoy.toFixed(2)} en ingresos. Ya puedes verlo en la pestaña Ingresos.`;

  const buttons: QuickButton[] = [
    { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
    {
      id: 'b-sem',
      label: '¿Cómo voy en la semana?',
      payload: '¿Estoy ganando en la semana?',
    },
  ];

  return { text, buttons };
}

export function formatPendingNotebookReply(draft: PendingConfirmation): {
  text: string;
  buttons: QuickButton[];
} {
  const text =
    `Leí esto en tu cuadernillo (${draft.producto}):\n` +
    `• Ventas: S/ ${draft.ventas.toFixed(2)}\n` +
    `• Gastos: S/ ${draft.gastos.toFixed(2)}\n` +
    `• Horas trabajadas: ${draft.horasTrabajo} h\n` +
    `Nota: ${draft.notaClaridad || 'Algunos números se ven poco claros.'}\n\n` +
    `¿Estos números son correctos para guardarlos?`;

  const buttons: QuickButton[] = [
    { id: 'b-ok', label: 'Sí, es correcto', payload: 'Sí, es correcto' },
    { id: 'b-fix', label: 'Corregir números', payload: 'Corregir números' },
    { id: 'b-no', label: 'Cancelar', payload: 'Cancelar' },
  ];

  return { text, buttons };
}

export function formatConsultaReply(
  tipo: string,
  summary: DashboardSummary
): {
  text: string;
  buttons: QuickButton[];
  semaforoBadge?: {
    nivel: 'verde' | 'ambar' | 'rojo';
    etiqueta: string;
    gananciaPorHora: number;
  };
} {
  let text = '';
  let semaforoBadge:
    | {
        nivel: 'verde' | 'ambar' | 'rojo';
        etiqueta: string;
        gananciaPorHora: number;
      }
    | undefined;

  if (tipo === 'ganancia_hoy') {
    if (summary.hoy.registrosCount === 0 && summary.semana.registrosCount === 0) {
      text =
        'Todavía no tienes ventas registradas. Cuéntame por texto, audio o foto de tu cuadernillo qué vendiste hoy y cuántas horas trabajaste.';
    } else if (summary.hoy.registrosCount === 0) {
      text =
        `Hoy todavía no registras ventas. En la semana llevas S/ ${summary.semana.gananciaNeta.toFixed(2)} netos (S/ ${summary.semana.gananciaPorHora.toFixed(2)} por hora).\n` +
        `Cuéntame qué vendiste hoy por voz, texto o foto de cuadernillo.`;
    } else {
      const meta = getSemaforoMeta(summary.hoy.semaforo);
      semaforoBadge = {
        nivel: summary.hoy.semaforo,
        etiqueta: meta.label,
        gananciaPorHora: summary.hoy.gananciaPorHora,
      };
      text =
        `Hoy vendiste S/ ${summary.hoy.ventas.toFixed(2)} y gastaste S/ ${summary.hoy.gastos.toFixed(2)}.\n` +
        `Tu ganancia neta de hoy es S/ ${summary.hoy.gananciaNeta.toFixed(2)} en ${summary.hoy.horasTrabajo} h → S/ ${summary.hoy.gananciaPorHora.toFixed(2)} por hora.\n` +
        `${meta.icon} ${meta.label}.`;
    }
  } else if (tipo === 'ganancia_semana') {
    if (summary.semana.registrosCount === 0) {
      text =
        'Aún no registras ventas esta semana. Envía tu primera venta por voz, texto o foto de cuadernillo para calcular tu ganancia real y tu semáforo.';
    } else {
      const meta = getSemaforoMeta(summary.semana.semaforo);
      semaforoBadge = {
        nivel: summary.semana.semaforo,
        etiqueta: meta.label,
        gananciaPorHora: summary.semana.gananciaPorHora,
      };
      const estadoSemana =
        summary.semana.gananciaNeta > 0 ? 'Sí estás ganando' : 'Estás ajustada';
      text =
        `${estadoSemana} esta semana: ventas de S/ ${summary.semana.ventas.toFixed(2)}, gastos de S/ ${summary.semana.gastos.toFixed(2)}.\n` +
        `Ganancia neta semanal: S/ ${summary.semana.gananciaNeta.toFixed(2)} en ${summary.semana.horasTrabajo} h (S/ ${summary.semana.gananciaPorHora.toFixed(2)}/hora).\n` +
        `${meta.icon} ${meta.label}. Además sumaste ${summary.semana.horasCuidado} h de cuidado familiar.`;
    }
  } else if (tipo === 'mejor_producto') {
    if (summary.mejorProducto && summary.peorProducto) {
      const best = summary.mejorProducto;
      const worst = summary.peorProducto;
      text =
        `Te conviene priorizar "${best.producto}": te deja S/ ${best.gananciaPorHora.toFixed(2)} por hora.\n` +
        `En cambio, "${worst.producto}" te deja S/ ${worst.gananciaPorHora.toFixed(2)} por hora.\n` +
        `Si vendes más de "${best.producto}", puedes ganar lo mismo trabajando menos horas.`;
    } else if (summary.mejorProducto) {
      text = `Tu producto registrado es "${summary.mejorProducto.producto}", con S/ ${summary.mejorProducto.gananciaPorHora.toFixed(2)} por hora.`;
    } else {
      text =
        'Aún no hay productos registrados. Registra dos productos distintos para compararlos por hora.';
    }
  } else if (tipo === 'resumen_cuidado') {
    text =
      `Esta semana registraste ${summary.semana.horasTrabajo} h en tu negocio y ${summary.semana.horasCuidado} h de cuidado familiar.\n` +
      `Tienes ${summary.semana.horasRecuperadasEstimadas} h bloqueadas para descanso en Mi Semana y ${summary.bancoHorasMinka} h disponibles en Red Minka.`;
  } else {
    const ref =
      summary.hoy.registrosCount > 0 ? summary.hoy : summary.semana;
    if (ref.registrosCount === 0) {
      text =
        'Aún no tengo ventas registradas para calcular cuánto vale tu hora. Cuéntame una venta con tus gastos y horas trabajadas.';
    } else {
      const labelPeriodo =
        summary.hoy.registrosCount > 0 ? 'hoy' : 'en la semana';
      const meta = getSemaforoMeta(ref.semaforo);
      semaforoBadge = {
        nivel: ref.semaforo,
        etiqueta: meta.label,
        gananciaPorHora: ref.gananciaPorHora,
      };
      text =
        `Tu hora vale S/ ${ref.gananciaPorHora.toFixed(2)} ${labelPeriodo} (ganancia neta S/ ${ref.gananciaNeta.toFixed(2)} en ${ref.horasTrabajo} h).\n` +
        `${meta.icon} ${meta.label}. ${meta.frase}`;
    }
  }

  const buttons: QuickButton[] = [
    { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
    {
      id: 'b-prod',
      label: '¿Qué conviene vender?',
      payload: '¿Qué producto me conviene vender más?',
    },
    {
      id: 'b-sem',
      label: '¿Cómo voy en la semana?',
      payload: '¿Estoy ganando en la semana?',
    },
  ];

  return { text, buttons, semaforoBadge };
}
