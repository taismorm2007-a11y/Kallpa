import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HeartHandshake,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import type {
  DashboardSummary,
  RespiroCheckin,
  SemaforoNivel,
} from '../types/kallpa';

interface MiSemaforoPanelProps {
  summary: DashboardSummary;
  respiroHistory: RespiroCheckin[];
  onQuickPrompt: (text: string) => Promise<void>;
}

function getSemaforoDisplay(nivel: SemaforoNivel) {
  if (nivel === 'verde') {
    return {
      Icon: CheckCircle2,
      titulo: 'Semáforo Verde · Alta',
      subtitulo: 'Vas muy bien: tu hora supera los S/ 12.00',
      containerClass: 'bg-emerald-50/70 border-emerald-200 text-emerald-900',
      iconClass: 'text-emerald-600',
    };
  }
  if (nivel === 'ambar') {
    return {
      Icon: AlertTriangle,
      titulo: 'Semáforo Ámbar · Media',
      subtitulo: 'Puedes mejorar priorizando productos de mayor margen por hora',
      containerClass: 'bg-amber-50/70 border-amber-200 text-amber-900',
      iconClass: 'text-amber-600',
    };
  }
  return {
    Icon: XCircle,
    titulo: 'Semáforo Rojo · Baja',
    subtitulo: 'Revisa tus costos o las horas invertidas por unidad',
    containerClass: 'bg-red-50/70 border-red-200 text-red-900',
    iconClass: 'text-red-600',
  };
}

export const MiSemaforoPanel: React.FC<MiSemaforoPanelProps> = React.memo(
  ({ summary, respiroHistory, onQuickPrompt }) => {
    const [period, setPeriod] = useState<'hoy' | 'semana'>('semana');
    const activeStats = period === 'hoy' ? summary.hoy : summary.semana;
    const isEmpty = activeStats.registrosCount === 0;
    const sem = isEmpty
      ? {
          Icon: Clock,
          titulo: 'Sin registros todavía · Listo para empezar',
          subtitulo:
            'Envía tu primera venta por voz, texto o foto de cuadernillo en el chat para calcular tu semáforo',
          containerClass:
            'bg-[#F7FAFF] border-[#C7DDFB] text-[#0A1D42]',
          iconClass: 'text-[#008BF8]',
        }
      : getSemaforoDisplay(activeStats.semaforo);
    const SemIcon = sem.Icon;
    const latestRespiro = respiroHistory[0];

    return (
      <div className="space-y-6">
        {/* Header + Period Switch */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-[#0A1D42]">
              Mi Semáforo y Ganancia Real
            </h2>
            <p className="text-sm text-[#4B628A]">
              Cálculos exactos de tu negocio y tu tiempo
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#EEF4FC] rounded-xl border border-[#D5E4FA]">
            <button
              type="button"
              onClick={() => setPeriod('hoy')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                period === 'hoy'
                  ? 'bg-[#008BF8] text-white'
                  : 'text-[#4B628A] hover:text-[#0A1D42]'
              }`}
            >
              Solo hoy ({summary.hoy.registrosCount})
            </button>
            <button
              type="button"
              onClick={() => setPeriod('semana')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                period === 'semana'
                  ? 'bg-[#008BF8] text-white'
                  : 'text-[#4B628A] hover:text-[#0A1D42]'
              }`}
            >
              Últimos 7 días ({summary.semana.registrosCount})
            </button>
          </div>
        </div>

        {/* Primary Semaphore & Hourly Rate Banner */}
        <div
          className={`rounded-2xl border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${sem.containerClass}`}
        >
          <div className="flex items-start gap-3.5">
            <SemIcon className={`w-8 h-8 shrink-0 mt-0.5 ${sem.iconClass}`} />
            <div>
              <p className="text-base font-semibold">{sem.titulo}</p>
              <p className="text-sm opacity-90 mt-0.5">{sem.subtitulo}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs opacity-80">
                <span>Verde: ≥ S/ 12/h</span>
                <span aria-hidden="true">·</span>
                <span>Ámbar: S/ 6–11.99/h</span>
                <span aria-hidden="true">·</span>
                <span>Rojo: &lt; S/ 6/h</span>
              </div>
            </div>
          </div>

          <div className="sm:text-right shrink-0">
            <p className="text-xs font-medium uppercase tracking-wider opacity-75">
              Ganancia por hora
            </p>
            <p className="text-3xl font-bold font-mono tabular-nums mt-0.5">
              S/ {activeStats.gananciaPorHora.toFixed(2)}
              <span className="text-sm font-normal opacity-75"> /h</span>
            </p>
          </div>
        </div>

        {/* 4 Key Deterministic Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white border border-[#D5E4FA] rounded-xl p-4">
            <p className="text-xs text-[#4B628A]">Ventas</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-[#0A1D42] mt-1">
              S/ {activeStats.ventas.toFixed(2)}
            </p>
          </div>
          <div className="bg-white border border-[#D5E4FA] rounded-xl p-4">
            <p className="text-xs text-[#4B628A]">Gastos</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-[#0A1D42] mt-1">
              S/ {activeStats.gastos.toFixed(2)}
            </p>
          </div>
          <div className="bg-[#EEF4FC] border border-[#C7DDFB] rounded-xl p-4">
            <p className="text-xs text-[#0B3278] font-medium">Ganancia neta</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-[#008BF8] mt-1">
              S/ {activeStats.gananciaNeta.toFixed(2)}
            </p>
          </div>
          <div className="bg-white border border-[#D5E4FA] rounded-xl p-4">
            <p className="text-xs text-[#4B628A]">Trabajo vs. cuidado</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-[#0A1D42] mt-1">
              {activeStats.horasTrabajo}h / {activeStats.horasCuidado}h
            </p>
          </div>
        </div>

        {/* Product Profitability + Respiro Care Balance */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 bg-white border border-[#D5E4FA] rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E3ECF9] bg-[#F7FAFF] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-[#008BF8]" />
                <h3 className="text-sm font-semibold text-[#0A1D42]">
                  Rentabilidad por producto
                </h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  onQuickPrompt('¿Qué producto me conviene vender más?')
                }
                className="text-xs font-medium text-[#008BF8] hover:text-[#0B3278] hover:underline whitespace-nowrap shrink-0"
              >
                Preguntar al chat
              </button>
            </div>

            {summary.productos.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#4B628A]">
                Aún no hay productos registrados. Envía una venta por el chat.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#F7FAFF] text-xs text-[#4B628A] border-b border-[#E3ECF9]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Producto</th>
                      <th className="py-2.5 px-3 font-medium text-right">
                        Neta
                      </th>
                      <th className="py-2.5 px-3 font-medium text-right">
                        Horas
                      </th>
                      <th className="py-2.5 px-4 font-medium text-right">
                        S/ por hora
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3ECF9]">
                    {summary.productos.map((prod) => {
                      const labelColor =
                        prod.semaforo === 'verde'
                          ? 'text-emerald-700'
                          : prod.semaforo === 'ambar'
                            ? 'text-amber-700'
                            : 'text-rose-700';
                      const textNivel =
                        prod.semaforo === 'verde'
                          ? 'Alta'
                          : prod.semaforo === 'ambar'
                            ? 'Media'
                            : 'Baja';
                      return (
                        <tr key={prod.producto} className="hover:bg-[#F7FAFF]">
                          <td className="py-2.5 px-4 font-medium text-[#0A1D42]">
                            {prod.producto}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0B3278]">
                            S/ {prod.gananciaNetaTotal.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#4B628A]">
                            {prod.horasTotales} h
                          </td>
                          <td
                            className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${labelColor}`}
                          >
                            S/ {prod.gananciaPorHora.toFixed(2)} · {textNivel}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Respiro Box */}
          <div className="bg-[#F7FAFF] border border-[#D5E4FA] rounded-2xl p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-[#0A1D42]">
                <HeartHandshake className="w-4 h-4 text-[#008BF8]" />
                <h3 className="text-sm font-semibold">Respiro y Cuidado</h3>
              </div>
              <p className="text-xs text-[#4B628A] mt-1">
                Horas recuperadas esta semana:{' '}
                <span className="font-mono tabular-nums font-semibold text-[#0B3278]">
                  {summary.semana.horasRecuperadasEstimadas} h
                </span>
              </p>
              <p className="text-sm text-[#0B3278] mt-3 leading-relaxed">
                {latestRespiro
                  ? latestRespiro.sugerencia
                  : 'Haz un chequeo rápido de 1 minuto para equilibrar tus ventas y descansos.'}
              </p>
            </div>

            <div className="mt-4 pt-3 border-t border-[#D5E4FA] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  onQuickPrompt(
                    'Me siento cansada hoy, quiero hacer mi chequeo Respiro.'
                  )
                }
                className="w-full py-2 px-3 text-xs font-semibold text-white bg-[#008BF8] rounded-xl hover:bg-[#0B3278] transition-colors"
              >
                Hacer chequeo Respiro ahora
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
);
