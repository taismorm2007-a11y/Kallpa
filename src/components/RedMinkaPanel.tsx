import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  History,
  MapPin,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  PERU_DEPARTAMENTOS,
  formatZonaPeru,
  parseZonaPeru,
} from '../data/peruUbigeo';
import type { MinkaShift } from '../types/kallpa';

interface RedMinkaPanelProps {
  shifts: MinkaShift[];
  bancoHoras: number;
  onToggleShift: (id: string) => Promise<void>;
  onDeleteShift: (id: string) => Promise<void>;
  onCreateShift: (payload: {
    vecina: string;
    zona: string;
    dia: string;
    horario: string;
    horas: number;
    tipo: 'ofrece' | 'solicita';
  }) => Promise<void>;
}

const WEEKDAY_HEADERS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];
const SHORT_DAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function getLocalTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysISO(baseISO: string, days: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatDateLabelEs(isoOrText: string, todayISO: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoOrText)) {
    return isoOrText;
  }
  const [y, m, d] = isoOrText.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dayName = SHORT_DAYS_ES[dt.getDay()];
  const prefix = isoOrText === todayISO ? 'Hoy · ' : '';
  return `${prefix}${dayName} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

function buildTimeSlots(): Array<{ minutes: number; label: string }> {
  const slots: Array<{ minutes: number; label: string }> = [];
  for (let mins = 6 * 60; mins <= 22 * 60; mins += 30) {
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    slots.push({ minutes: mins, label: `${hh}:${mm}` });
  }
  return slots;
}

const ALL_TIME_SLOTS = buildTimeSlots();

function getCurrentMinutesLocal(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

export const RedMinkaPanel: React.FC<RedMinkaPanelProps> = ({
  shifts,
  bancoHoras,
  onToggleShift,
  onDeleteShift,
  onCreateShift,
}) => {
  const todayISO = getLocalTodayISO();
  const currentMinutes = getCurrentMinutesLocal();

  // If it's already late at night with no future slots today, default to tomorrow
  const hasFutureSlotsToday = ALL_TIME_SLOTS.some(
    (s) => s.minutes >= currentMinutes && s.minutes <= 21 * 60 + 30
  );
  const initialDateISO = hasFutureSlotsToday ? todayISO : addDaysISO(todayISO, 1);

  const [vecina, setVecina] = useState('');
  const [departamento, setDepartamento] = useState('Lima');
  const [distrito, setDistrito] = useState('San Juan de Lurigancho');
  const [distritoCustom, setDistritoCustom] = useState('');
  const [tipo, setTipo] = useState<'ofrece' | 'solicita'>('ofrece');

  const [selectedDateISO, setSelectedDateISO] = useState(initialDateISO);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calMonth, setCalMonth] = useState(() => {
    const [y, m] = initialDateISO.split('-').map(Number);
    return { year: y, month: m - 1 };
  });

  const availableStartSlots = useMemo(() => {
    const maxStart = 21 * 60 + 30;
    if (selectedDateISO === todayISO) {
      return ALL_TIME_SLOTS.filter(
        (s) => s.minutes >= currentMinutes && s.minutes <= maxStart
      );
    }
    return ALL_TIME_SLOTS.filter((s) => s.minutes <= maxStart);
  }, [selectedDateISO, todayISO, currentMinutes]);

  const [startMinutes, setStartMinutes] = useState<number>(() => {
    if (initialDateISO === todayISO) {
      const next = ALL_TIME_SLOTS.find(
        (s) => s.minutes >= currentMinutes && s.minutes <= 21 * 60 + 30
      );
      return next ? next.minutes : 9 * 60;
    }
    return 9 * 60;
  });

  const availableEndSlots = useMemo(
    () => ALL_TIME_SLOTS.filter((s) => s.minutes > startMinutes),
    [startMinutes]
  );

  const [endMinutes, setEndMinutes] = useState<number>(() => {
    const initStart =
      initialDateISO === todayISO
        ? (ALL_TIME_SLOTS.find(
            (s) => s.minutes >= currentMinutes && s.minutes <= 21 * 60 + 30
          )?.minutes ?? 9 * 60)
        : 9 * 60;
    return Math.min(22 * 60, initStart + 120);
  });

  const [submitting, setSubmitting] = useState(false);

  // List filters ordered by Departamento & Distrito
  const [filterDep, setFilterDep] = useState<string>('TODOS');
  const [filterDist, setFilterDist] = useState<string>('TODOS');

  const selectedDepObj = useMemo(
    () =>
      PERU_DEPARTAMENTOS.find((d) => d.nombre === departamento) ??
      PERU_DEPARTAMENTOS[0],
    [departamento]
  );

  const handleDepartamentoChange = (nextDep: string) => {
    setDepartamento(nextDep);
    const found = PERU_DEPARTAMENTOS.find((d) => d.nombre === nextDep);
    setDistrito(found?.distritos[0] ?? 'OTRO');
    setDistritoCustom('');
  };

  const handleSelectDate = (iso: string) => {
    if (iso < todayISO) return;
    setSelectedDateISO(iso);
    setCalendarOpen(false);

    const nextStarts =
      iso === todayISO
        ? ALL_TIME_SLOTS.filter(
            (s) => s.minutes >= getCurrentMinutesLocal() && s.minutes <= 21 * 60 + 30
          )
        : ALL_TIME_SLOTS.filter((s) => s.minutes <= 21 * 60 + 30);

    if (nextStarts.length > 0 && !nextStarts.some((s) => s.minutes === startMinutes)) {
      const firstStart = nextStarts[0].minutes;
      setStartMinutes(firstStart);
      setEndMinutes(Math.min(22 * 60, firstStart + 120));
    }
  };

  const handleStartChange = (nextStart: number) => {
    setStartMinutes(nextStart);
    if (endMinutes <= nextStart) {
      setEndMinutes(Math.min(22 * 60, nextStart + 60));
    }
  };

  const durationHours = Math.max(
    0.5,
    Math.min(24, Math.round(((endMinutes - startMinutes) / 60) * 10) / 10)
  );

  const startLabel =
    ALL_TIME_SLOTS.find((s) => s.minutes === startMinutes)?.label ?? '09:00';
  const endLabel =
    ALL_TIME_SLOTS.find((s) => s.minutes === endMinutes)?.label ?? '11:00';

  const resolvedDistrito =
    distrito === 'OTRO' ? distritoCustom.trim() : distrito;

  const canSubmit =
    vecina.trim().length > 0 &&
    departamento.trim().length > 0 &&
    resolvedDistrito.length > 0 &&
    selectedDateISO >= todayISO &&
    availableStartSlots.length > 0 &&
    endMinutes > startMinutes;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      await onCreateShift({
        vecina: vecina.trim(),
        zona: formatZonaPeru(departamento, resolvedDistrito),
        dia: selectedDateISO,
        horario: `${startLabel} – ${endLabel}`,
        horas: durationHours,
        tipo,
      });
      setVecina('');
      setDistritoCustom('');
    } finally {
      setSubmitting(false);
    }
  };

  // Calendar matrix for calMonth
  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(calMonth.year, calMonth.month, 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
    const cells: Array<{ day: number; iso: string } | null> = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push({ day, iso });
    }
    return cells;
  }, [calMonth]);

  const [todayYear, todayMonth] = todayISO.split('-').map(Number);
  const canPrevMonth =
    calMonth.year > todayYear ||
    (calMonth.year === todayYear && calMonth.month > todayMonth - 1);

  const stepMonth = (delta: number) => {
    setCalMonth((prev) => {
      const dt = new Date(prev.year, prev.month + delta, 1);
      return { year: dt.getFullYear(), month: dt.getMonth() };
    });
  };

  // Group/Filter/Sort shifts by Departamento -> Distrito -> Fecha -> Horario
  const parsedShifts = useMemo(
    () =>
      shifts.map((s) => ({
        shift: s,
        loc: parseZonaPeru(s.zona),
      })),
    [shifts]
  );

  const presentDepartamentos = useMemo(() => {
    const set = new Set<string>();
    parsedShifts.forEach(({ loc }) => set.add(loc.departamento));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [parsedShifts]);

  const presentDistritos = useMemo(() => {
    const set = new Set<string>();
    parsedShifts.forEach(({ loc }) => {
      if (filterDep === 'TODOS' || loc.departamento === filterDep) {
        set.add(loc.distrito);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [parsedShifts, filterDep]);

  const activeAndSortedShifts = useMemo(() => {
    return parsedShifts
      .filter(({ loc }) => {
        if (filterDep !== 'TODOS' && loc.departamento !== filterDep) return false;
        if (filterDist !== 'TODOS' && loc.distrito !== filterDist) return false;
        return true;
      })
      .sort((a, b) => {
        const depCmp = a.loc.departamento.localeCompare(
          b.loc.departamento,
          'es'
        );
        if (depCmp !== 0) return depCmp;
        const distCmp = a.loc.distrito.localeCompare(b.loc.distrito, 'es');
        if (distCmp !== 0) return distCmp;
        const dayCmp = a.shift.dia.localeCompare(b.shift.dia, 'es');
        if (dayCmp !== 0) return dayCmp;
        return a.shift.horario.localeCompare(b.shift.horario, 'es');
      });
  }, [parsedShifts, filterDep, filterDist]);

  // Short care history (requested / given) from reserved/completed shifts
  const careHistory = useMemo(() => {
    const reserved = parsedShifts.filter(
      ({ shift }) => shift.estado === 'reservado'
    );
    const givenHours = reserved
      .filter(({ shift }) => shift.tipo === 'ofrece')
      .reduce((acc, { shift }) => acc + shift.horas, 0);
    const requestedHours = reserved
      .filter(({ shift }) => shift.tipo === 'solicita')
      .reduce((acc, { shift }) => acc + shift.horas, 0);
    return { items: reserved, givenHours, requestedHours };
  }, [parsedShifts]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-[#0A1D42]">
            Red Minka · Cuidado Vecinal
          </h2>
          <p className="text-sm text-[#4B628A] mt-0.5">
            Ordenado por departamento y distrito en todo el Perú, con turnos de
            hoy en adelante
          </p>
        </div>

        <div className="bg-[#EEF4FC] border border-[#C7DDFB] rounded-xl px-4 py-2.5 text-right">
          <p className="text-xs text-[#4B628A]">Banco de horas comunitario</p>
          <p className="text-lg font-semibold font-mono tabular-nums text-[#008BF8]">
            {bancoHoras.toFixed(1)} h disponibles
          </p>
        </div>
      </div>

      {/* Add New Shift Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-[#D5E4FA] rounded-2xl p-4 space-y-3.5"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0A1D42]">
          <Plus className="w-4 h-4 text-[#008BF8]" />
          <h3>Agregar turno en Red Minka</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Vecina */}
          <label className="block space-y-1">
            <span className="text-xs text-[#4B628A]">Nombre de vecina</span>
            <input
              type="text"
              maxLength={60}
              value={vecina}
              onChange={(e) => setVecina(e.target.value)}
              placeholder="Ej. Rosa Huamán"
              className="w-full h-9 px-3 text-xs border border-[#D5E4FA] rounded-xl text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
            />
          </label>

          {/* Departamento */}
          <label className="block space-y-1">
            <span className="text-xs text-[#4B628A]">Departamento</span>
            <select
              value={departamento}
              onChange={(e) => handleDepartamentoChange(e.target.value)}
              className="w-full h-9 px-2.5 text-xs border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
            >
              {PERU_DEPARTAMENTOS.map((dep) => (
                <option key={dep.nombre} value={dep.nombre}>
                  {dep.nombre}
                </option>
              ))}
            </select>
          </label>

          {/* Distrito */}
          <div className="space-y-1">
            <label className="block space-y-1">
              <span className="text-xs text-[#4B628A]">Distrito</span>
              <select
                value={distrito}
                onChange={(e) => setDistrito(e.target.value)}
                className="w-full h-9 px-2.5 text-xs border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
              >
                {selectedDepObj.distritos.map((dist) => (
                  <option key={dist} value={dist}>
                    {dist}
                  </option>
                ))}
                <option value="OTRO">Otro distrito…</option>
              </select>
            </label>
            {distrito === 'OTRO' && (
              <input
                type="text"
                maxLength={40}
                value={distritoCustom}
                onChange={(e) => setDistritoCustom(e.target.value)}
                placeholder="Escribe tu distrito"
                className="w-full h-8 px-2.5 text-xs border border-[#CFE0F8] rounded-lg bg-[#F7FAFF] text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
              />
            )}
          </div>

          {/* Tipo de turno */}
          <label className="block space-y-1">
            <span className="text-xs text-[#4B628A]">Tipo de turno</span>
            <select
              value={tipo}
              onChange={(e) =>
                setTipo(e.target.value === 'solicita' ? 'solicita' : 'ofrece')
              }
              className="w-full h-9 px-2.5 text-xs border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
            >
              <option value="ofrece">Ofrece cuidado</option>
              <option value="solicita">Solicita cuidado</option>
            </select>
          </label>

          {/* Expandable Calendar Date Picker */}
          <div className="space-y-1 relative">
            <span className="block text-xs text-[#4B628A]">
              Fecha (desde hoy en adelante)
            </span>
            <button
              type="button"
              onClick={() => setCalendarOpen((v) => !v)}
              aria-expanded={calendarOpen}
              className="w-full h-9 px-3 text-xs border border-[#D5E4FA] hover:border-[#008BF8] rounded-xl bg-white text-[#0A1D42] flex items-center justify-between gap-2 transition-colors"
            >
              <span className="flex items-center gap-2 font-medium truncate">
                <Calendar className="w-3.5 h-3.5 text-[#008BF8] shrink-0" />
                <span className="font-mono tabular-nums truncate">
                  {formatDateLabelEs(selectedDateISO, todayISO)}
                </span>
              </span>
              {calendarOpen ? (
                <ChevronUp className="w-3.5 h-3.5 text-[#4B628A] shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-[#4B628A] shrink-0" />
              )}
            </button>

            {calendarOpen && (
              <div className="absolute left-0 top-full mt-1.5 z-30 w-72 bg-white border border-[#C7DDFB] rounded-2xl p-3 shadow-lg space-y-2.5">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    disabled={!canPrevMonth}
                    onClick={() => stepMonth(-1)}
                    aria-label="Mes anterior"
                    className="p-1.5 rounded-lg text-[#0B3278] hover:bg-[#EEF4FC] disabled:opacity-30"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-semibold text-[#0A1D42]">
                    {MONTH_NAMES_ES[calMonth.month]} {calMonth.year}
                  </span>
                  <button
                    type="button"
                    onClick={() => stepMonth(1)}
                    aria-label="Mes siguiente"
                    className="p-1.5 rounded-lg text-[#0B3278] hover:bg-[#EEF4FC]"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-[#4B628A]">
                  {WEEKDAY_HEADERS.map((wd) => (
                    <div key={wd} className="py-1">
                      {wd}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {calendarCells.map((cell, idx) => {
                    if (!cell) {
                      return <div key={`empty-${idx}`} />;
                    }
                    const isPast = cell.iso < todayISO;
                    const isSelected = cell.iso === selectedDateISO;
                    const isToday = cell.iso === todayISO;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={isPast}
                        onClick={() => handleSelectDate(cell.iso)}
                        className={`h-8 rounded-lg text-xs font-mono tabular-nums transition-colors ${
                          isSelected
                            ? 'bg-[#008BF8] text-white font-semibold'
                            : isPast
                              ? 'text-[#B5C4DC] cursor-not-allowed'
                              : isToday
                                ? 'bg-[#EEF4FC] text-[#0B3278] font-semibold border border-[#99C7FB] hover:bg-[#D5E4FA]'
                                : 'text-[#0A1D42] hover:bg-[#EEF4FC]'
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Horario (Hora inicio -> Hora fin desde ahora en adelante) */}
          <div className="space-y-1">
            <span className="block text-xs text-[#4B628A]">
              Horario ({durationHours} h)
            </span>
            {availableStartSlots.length === 0 ? (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-2 leading-snug">
                Ya pasaron los horarios de hoy. Elige mañana en el calendario.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  aria-label="Hora de inicio"
                  value={startMinutes}
                  onChange={(e) => handleStartChange(Number(e.target.value))}
                  className="h-9 px-2 text-xs font-mono tabular-nums border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
                >
                  {availableStartSlots.map((slot) => (
                    <option key={slot.minutes} value={slot.minutes}>
                      De {slot.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Hora de fin"
                  value={endMinutes}
                  onChange={(e) => setEndMinutes(Number(e.target.value))}
                  className="h-9 px-2 text-xs font-mono tabular-nums border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
                >
                  {availableEndSlots.map((slot) => (
                    <option key={slot.minutes} value={slot.minutes}>
                      A {slot.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 text-xs text-[#4B628A]">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Grupos pequeños entre vecinas verificadas · Solo fechas y horas a
              futuro
            </span>
          </div>
          <button
            type="submit"
            disabled={!canSubmit || submitting}
            className="px-4 py-2 text-xs font-medium bg-[#008BF8] text-white rounded-xl hover:bg-[#0B3278] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {submitting ? 'Guardando…' : 'Agregar turno'}
          </button>
        </div>
      </form>

      {/* Filter & Ordered Shifts List by Departamento and Distrito */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#0A1D42] flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-[#008BF8]" />
            <span>Turnos ordenados por departamento y distrito</span>
          </h3>

          {shifts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filtrar por departamento"
                value={filterDep}
                onChange={(e) => {
                  setFilterDep(e.target.value);
                  setFilterDist('TODOS');
                }}
                className="h-8 px-2.5 text-xs border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
              >
                <option value="TODOS">Todos los departamentos</option>
                {presentDepartamentos.map((dep) => (
                  <option key={dep} value={dep}>
                    {dep}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por distrito"
                value={filterDist}
                onChange={(e) => setFilterDist(e.target.value)}
                className="h-8 px-2.5 text-xs border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
              >
                <option value="TODOS">Todos los distritos</option>
                {presentDistritos.map((dist) => (
                  <option key={dist} value={dist}>
                    {dist}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="bg-white border border-[#D5E4FA] rounded-2xl divide-y divide-[#E3ECF9]">
          {activeAndSortedShifts.length === 0 ? (
            <div className="p-8 text-center space-y-1">
              <p className="text-sm font-medium text-[#0A1D42]">
                {shifts.length === 0
                  ? 'No hay turnos agregados todavía'
                  : 'No hay turnos en ese departamento o distrito'}
              </p>
              <p className="text-xs text-[#4B628A]">
                {shifts.length === 0
                  ? 'Elige tu departamento, distrito, fecha en el calendario y horario arriba.'
                  : 'Cambia el filtro para ver los demás departamentos.'}
              </p>
            </div>
          ) : (
            activeAndSortedShifts.map(({ shift, loc }) => (
              <div
                key={shift.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-[#0A1D42]">
                    <Users className="w-4 h-4 text-[#008BF8] shrink-0" />
                    <span>{shift.vecina}</span>
                    <span aria-hidden="true" className="text-[#8BA3C7]">
                      ·
                    </span>
                    <span className="text-xs font-medium text-[#0B3278]">
                      {loc.departamento} / {loc.distrito}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B628A]">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <CalendarClock className="w-3.5 h-3.5 text-[#6B84AD]" />
                      {formatDateLabelEs(shift.dia, todayISO)} · {shift.horario}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {shift.horas} h
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        shift.tipo === 'ofrece'
                          ? 'text-emerald-700 font-medium'
                          : 'text-[#008BF8] font-medium'
                      }
                    >
                      {shift.tipo === 'ofrece'
                        ? 'Ofrece cuidado'
                        : 'Solicita cuidado'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onToggleShift(shift.id)}
                    className={`px-3.5 py-2 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                      shift.estado === 'reservado'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                        : 'bg-white border-[#D5E4FA] text-[#0B3278] hover:border-[#008BF8] hover:bg-[#F7FAFF]'
                    }`}
                  >
                    {shift.estado === 'reservado'
                      ? 'Turno confirmado (liberar)'
                      : shift.tipo === 'ofrece'
                        ? 'Reservar turno'
                        : 'Cubrir turno'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteShift(shift.id)}
                    aria-label={`Eliminar turno de ${shift.vecina}`}
                    className="p-2 text-[#6B84AD] hover:text-rose-600 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Short Care History (Given / Requested) */}
      <div className="bg-[#F7FAFF] border border-[#D5E4FA] rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#0B3278] flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-[#008BF8]" />
            <span>Historial reciente de cuidado</span>
          </h3>
          <div className="flex items-center gap-3 text-xs text-[#4B628A]">
            <span>
              Cuidado dado:{' '}
              <strong className="font-mono tabular-nums text-emerald-700">
                {careHistory.givenHours.toFixed(1)} h
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Cuidado pedido:{' '}
              <strong className="font-mono tabular-nums text-[#008BF8]">
                {careHistory.requestedHours.toFixed(1)} h
              </strong>
            </span>
          </div>
        </div>

        {careHistory.items.length === 0 ? (
          <p className="text-xs text-[#4B628A]">
            Cuando reserves o cubras un turno de cuidado, aparecerá aquí tu
            resumen corto de horas dadas o solicitadas.
          </p>
        ) : (
          <div className="divide-y divide-[#E3ECF9] bg-white border border-[#D5E4FA] rounded-xl">
            {careHistory.items.slice(0, 5).map(({ shift, loc }) => (
              <div
                key={`hist-${shift.id}`}
                className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className="font-medium text-[#0A1D42]">
                    {shift.tipo === 'ofrece'
                      ? 'Cuidado ofrecido'
                      : 'Cuidado solicitado'}
                  </span>{' '}
                  <span className="text-[#4B628A]">
                    · {shift.vecina} ({loc.departamento} / {loc.distrito})
                  </span>
                </div>
                <div className="font-mono tabular-nums text-[#4B628A] shrink-0">
                  {formatDateLabelEs(shift.dia, todayISO)} · {shift.horario} ·{' '}
                  <strong className="text-[#0B3278]">{shift.horas} h</strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
