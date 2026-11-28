import React, { useState } from 'react';
import {
  Briefcase,
  Coffee,
  Eraser,
  Heart,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type { BlockCategory, DashboardSummary, SemanaDay } from '../types/kallpa';

interface MiSemanaPanelProps {
  semana: SemanaDay[];
  summary: DashboardSummary;
  onToggleBlock: (
    dia: string,
    slot: 'manana' | 'tarde' | 'noche',
    category?: BlockCategory
  ) => Promise<void>;
  onClearCalendar: () => Promise<void>;
  onSuggestCalendar: () => Promise<void>;
  onQuickPrompt: (text: string) => Promise<void>;
}

const SLOT_LABELS: Array<{ key: 'manana' | 'tarde' | 'noche'; label: string }> = [
  { key: 'manana', label: 'Mañana' },
  { key: 'tarde', label: 'Tarde' },
  { key: 'noche', label: 'Noche' },
];

type BrushMode = 'rotar' | BlockCategory;

function getBlockMeta(cat: BlockCategory) {
  if (cat === 'trabajo') {
    return {
      Icon: Briefcase,
      label: 'Negocio',
      className:
        'bg-[#E8F3FF] border-[#9CC8FA] text-[#0B3278] hover:bg-[#D5E9FF]',
    };
  }
  if (cat === 'cuidado') {
    return {
      Icon: Heart,
      label: 'Cuidado',
      className:
        'bg-[#FCE7F3] border-[#FBCFE8] text-[#9D174D] hover:bg-[#FBCFE8]/70',
    };
  }
  if (cat === 'descanso') {
    return {
      Icon: Coffee,
      label: 'Descanso',
      className:
        'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100/70',
    };
  }
  return {
    Icon: Plus,
    label: 'Asignar',
    className:
      'bg-[#F7FAFF] border-dashed border-[#D5E4FA] text-[#6B84AD] hover:border-[#008BF8] hover:text-[#008BF8]',
  };
}

export const MiSemanaPanel: React.FC<MiSemanaPanelProps> = React.memo(
  ({
    semana,
    summary,
    onToggleBlock,
    onClearCalendar,
    onSuggestCalendar,
    onQuickPrompt,
  }) => {
    const [brush, setBrush] = useState<BrushMode>('trabajo');

    const handleSlotClick = (
      dia: string,
      slot: 'manana' | 'tarde' | 'noche'
    ) => {
      if (brush === 'rotar') {
        void onToggleBlock(dia, slot);
      } else {
        void onToggleBlock(dia, slot, brush);
      }
    };

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-[#0A1D42]">
              Mi Semana · Resumen general
            </h2>
            <p className="text-sm text-[#4B628A]">
              Resumen de tus ventas, horas de negocio, cuidado familiar y
              descanso semanal
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSuggestCalendar}
              className="px-3 py-1.5 text-xs font-medium text-[#0B3278] bg-white border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] hover:bg-[#F7FAFF] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Sugerir semana
            </button>
            <button
              type="button"
              onClick={onClearCalendar}
              className="px-3 py-1.5 text-xs font-medium text-[#4B628A] bg-white border border-[#D5E4FA] rounded-xl hover:border-rose-400 hover:text-rose-700 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Vaciar todo
            </button>
            <button
              type="button"
              onClick={() => onQuickPrompt('Mañana no trabajo, reservo descanso')}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#008BF8] rounded-xl hover:bg-[#0B3278] transition-colors whitespace-nowrap shrink-0"
            >
              Pedir descanso por chat
            </button>
          </div>
        </div>

        {/* Weekly Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[#EEF4FC] border border-[#C7DDFB] rounded-xl p-3.5">
            <p className="text-xs font-medium text-[#0B3278]">
              Ingresos semana
            </p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#008BF8] mt-0.5">
              S/ {summary.semana.ventas.toFixed(2)}
            </p>
          </div>
          <div className="bg-white border border-[#D5E4FA] rounded-xl p-3.5">
            <p className="text-xs text-[#4B628A]">Ganancia neta</p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#0A1D42] mt-0.5">
              S/ {summary.semana.gananciaNeta.toFixed(2)}
            </p>
          </div>
          <div className="bg-white border border-[#D5E4FA] rounded-xl p-3.5">
            <p className="text-xs text-[#4B628A]">Negocio vs. cuidado</p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#0A1D42] mt-0.5">
              {summary.semana.horasTrabajo}h / {summary.semana.horasCuidado}h
            </p>
          </div>
          <div className="bg-white border border-[#D5E4FA] rounded-xl p-3.5">
            <p className="text-xs text-[#4B628A]">Descanso protegido</p>
            <p className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {summary.semana.horasRecuperadasEstimadas} h
            </p>
          </div>
        </div>

        {/* Interactive Fill Brush Selector */}
        <div className="bg-white border border-[#D5E4FA] rounded-2xl p-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-[#4B628A] mr-1">
            Llenar bloques con:
          </span>
          <button
            type="button"
            onClick={() => setBrush('trabajo')}
            className={`px-3 py-1.5 text-xs font-medium rounded-xl border flex items-center gap-1.5 transition-colors ${
              brush === 'trabajo'
                ? 'bg-[#008BF8] text-white border-[#008BF8]'
                : 'bg-[#F7FAFF] text-[#0B3278] border-[#D5E4FA] hover:border-[#008BF8]'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            Negocio
          </button>
          <button
            type="button"
            onClick={() => setBrush('cuidado')}
            className={`px-3 py-1.5 text-xs font-medium rounded-xl border flex items-center gap-1.5 transition-colors ${
              brush === 'cuidado'
                ? 'bg-[#BE185D] text-white border-[#BE185D]'
                : 'bg-[#F7FAFF] text-[#4B628A] border-[#D5E4FA] hover:border-[#DB2777]'
            }`}
          >
            <Heart className="w-3.5 h-3.5" />
            Cuidado hijos
          </button>
          <button
            type="button"
            onClick={() => setBrush('descanso')}
            className={`px-3 py-1.5 text-xs font-medium rounded-xl border flex items-center gap-1.5 transition-colors ${
              brush === 'descanso'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-[#F7FAFF] text-[#4B628A] border-[#D5E4FA] hover:border-emerald-500'
            }`}
          >
            <Coffee className="w-3.5 h-3.5" />
            Descanso
          </button>
          <button
            type="button"
            onClick={() => setBrush('vacio')}
            className={`px-3 py-1.5 text-xs font-medium rounded-xl border flex items-center gap-1.5 transition-colors ${
              brush === 'vacio'
                ? 'bg-[#0B3278] text-white border-[#0B3278]'
                : 'bg-[#F7FAFF] text-[#4B628A] border-[#D5E4FA] hover:border-[#008BF8]'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            Dejar vacío
          </button>
          <button
            type="button"
            onClick={() => setBrush('rotar')}
            className={`px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors ${
              brush === 'rotar'
                ? 'bg-[#0B3278] text-white border-[#0B3278]'
                : 'bg-white text-[#4B628A] border-[#D5E4FA] hover:border-[#008BF8]'
            }`}
          >
            Alternar al clic
          </button>
        </div>

        {/* Weekly Calendar Grid */}
        <div className="bg-white border border-[#D5E4FA] rounded-2xl overflow-x-auto">
          <div className="min-w-[600px]">
            <div className="grid grid-cols-8 border-b border-[#E3ECF9] bg-[#F7FAFF] text-xs font-medium text-[#4B628A]">
              <div className="py-3 px-3">Bloque</div>
              {semana.map((day) => (
                <div
                  key={day.dia}
                  className="py-3 px-2 text-center font-semibold text-[#0B3278]"
                >
                  {day.dia}
                </div>
              ))}
            </div>

            <div className="divide-y divide-[#E3ECF9]">
              {SLOT_LABELS.map((slot) => (
                <div key={slot.key} className="grid grid-cols-8 items-stretch">
                  <div className="py-4 px-3 text-xs font-medium text-[#4B628A] flex items-center bg-[#F7FAFF]">
                    {slot.label}
                  </div>
                  {semana.map((day) => {
                    const cat = day.bloques[slot.key];
                    const meta = getBlockMeta(cat);
                    const Icon = meta.Icon;
                    return (
                      <div key={`${day.dia}-${slot.key}`} className="p-1.5">
                        <button
                          type="button"
                          onClick={() => handleSlotClick(day.dia, slot.key)}
                          className={`w-full h-full min-h-[58px] rounded-xl border px-1.5 py-2 flex flex-col items-center justify-center gap-1 transition-colors ${meta.className}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span className="text-[11px] font-medium leading-none">
                            {meta.label}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }
);
