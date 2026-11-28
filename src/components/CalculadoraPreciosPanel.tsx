import React, { useMemo, useState } from 'react';
import {
  Calculator,
  ChevronDown,
  ChevronUp,
  Clock,
  CopyPlus,
  Eraser,
  MessageSquare,
  Plus,
  Receipt,
  Save,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  EmprendimientoTipo,
  PendingQuoteDraft,
  PricingCalculationRequest,
  PricingCalculationResult,
  PricingMaterialItem,
  SavedQuote,
} from '../types/kallpa';

interface CalculadoraPreciosPanelProps {
  initialBusinessType: EmprendimientoTipo;
  savedQuotes: SavedQuote[];
  pendingQuoteDraft: PendingQuoteDraft | null;
  onSaveQuote: (req: PricingCalculationRequest) => Promise<void>;
  onDeleteQuote: (id: string) => Promise<void>;
  onSendToChat: (text: string) => Promise<void>;
}

interface RubroPreset {
  label: string;
  shortLabel: string;
  productoPlaceholder: string;
  productoEjemplo: string;
  unidadesTrabajo: string[];
  unidadesMaterial: string[];
  materialesEjemplo: PricingMaterialItem[];
  horasEjemplo: string;
  cantidadEjemplo: string;
}

const RUBRO_PRESETS: Record<EmprendimientoTipo, RubroPreset> = {
  comida: {
    label: 'Comida y Repostería (kg / g)',
    shortLabel: 'Comida · kg / g',
    productoPlaceholder: 'Ej. Torta casera / menú',
    productoEjemplo: 'Torta casera',
    unidadesTrabajo: ['kg', 'g', 'porción', 'L', 'ml', 'unidad'],
    unidadesMaterial: ['kg', 'g', 'L', 'ml', 'unid'],
    materialesEjemplo: [
      { id: 'm1', nombre: 'Harina preparada', cantidad: '1', unidad: 'kg', costo: 9.5 },
      { id: 'm2', nombre: 'Azúcar y mantequilla', cantidad: '500', unidad: 'g', costo: 11.0 },
      { id: 'm3', nombre: 'Huevos y empaque', cantidad: '1', unidad: 'unid', costo: 14.5 },
    ],
    horasEjemplo: '3',
    cantidadEjemplo: '2',
  },
  ropa: {
    label: 'Ropa y Confección (Tallas)',
    shortLabel: 'Ropa · Tallas',
    productoPlaceholder: 'Ej. Blusa / polera',
    productoEjemplo: 'Polera confeccionada',
    unidadesTrabajo: ['Talla S', 'Talla M', 'Talla L', 'Talla XL', 'Talla única'],
    unidadesMaterial: ['m', 'cm', 'unid', 'rollo'],
    materialesEjemplo: [
      { id: 'm1', nombre: 'Tela algodón', cantidad: '1.5', unidad: 'm', costo: 24.0 },
      { id: 'm2', nombre: 'Hilo, cierre y etiqueta', cantidad: '1', unidad: 'unid', costo: 6.5 },
    ],
    horasEjemplo: '2.5',
    cantidadEjemplo: '1',
  },
  calzado: {
    label: 'Zapatos y Calzado (Tallas)',
    shortLabel: 'Calzado · Tallas',
    productoPlaceholder: 'Ej. Sandalias / zapatos',
    productoEjemplo: 'Par de zapatos',
    unidadesTrabajo: ['Talla 35–37', 'Talla 38–40', 'Talla 41–43', 'Par a medida'],
    unidadesMaterial: ['par', 'dm²', 'unid', 'ml'],
    materialesEjemplo: [
      { id: 'm1', nombre: 'Cuero / capellada', cantidad: '1', unidad: 'par', costo: 28.0 },
      { id: 'm2', nombre: 'Suela y pegamento', cantidad: '1', unidad: 'par', costo: 18.0 },
    ],
    horasEjemplo: '4',
    cantidadEjemplo: '1',
  },
  otros: {
    label: 'Artesanía, Belleza u Otros',
    shortLabel: 'Otros rubros',
    productoPlaceholder: 'Ej. Pedido personalizado',
    productoEjemplo: 'Pedido personalizado',
    unidadesTrabajo: ['unidad', 'docena', 'hora servicio', 'paquete'],
    unidadesMaterial: ['unid', 'g', 'm', 'ml'],
    materialesEjemplo: [
      { id: 'm1', nombre: 'Insumos principales', cantidad: '1', unidad: 'unid', costo: 20.0 },
      { id: 'm2', nombre: 'Empaque', cantidad: '1', unidad: 'unid', costo: 4.5 },
    ],
    horasEjemplo: '2',
    cantidadEjemplo: '1',
  },
};

function computePricingLocal(
  req: PricingCalculationRequest
): PricingCalculationResult {
  const safeNum = (n: number) => (Number.isFinite(n) ? Math.max(0, n) : 0);
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  const costoHoraTrabajo = round2(safeNum(req.costoHoraTrabajo));
  const horasTrabajo = round2(safeNum(req.horasTrabajo));
  const cantidadProducida = Math.max(
    0.1,
    round2(safeNum(req.cantidadProducida) || 1)
  );
  const margenNegocioPct = Math.min(
    200,
    round2(safeNum(req.margenNegocioPct))
  );

  const costoMateriales = round2(
    req.materiales.reduce((acc, m) => acc + safeNum(m.costo), 0)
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
  const gananciaPorHoraEfectiva =
    horasTrabajo > 0
      ? round2(gananciaTotalConPrecioSugerido / horasTrabajo)
      : 0;
  const semaforo =
    gananciaPorHoraEfectiva >= 12
      ? 'verde'
      : gananciaPorHoraEfectiva >= 6
        ? 'ambar'
        : 'rojo';

  return {
    tipoEmprendimiento: req.tipoEmprendimiento,
    nombreProducto: req.nombreProducto || 'Producto',
    unidadTrabajo: req.unidadTrabajo || 'unidad',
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
    semaforo,
  };
}

export const CalculadoraPreciosPanel: React.FC<CalculadoraPreciosPanelProps> =
  React.memo(
    ({
      initialBusinessType,
      savedQuotes,
      pendingQuoteDraft,
      onSaveQuote,
      onDeleteQuote,
      onSendToChat,
    }) => {
      const [showManual, setShowManual] = useState(false);
      const [tipo, setTipo] = useState<EmprendimientoTipo>(
        initialBusinessType || 'comida'
      );
      const preset = RUBRO_PRESETS[tipo];

      const [nombreProducto, setNombreProducto] = useState('');
      const [unidadTrabajo, setUnidadTrabajo] = useState(
        preset.unidadesTrabajo[0]
      );
      const [cantidadProducida, setCantidadProducida] = useState('');
      const [costoHoraTrabajo, setCostoHoraTrabajo] = useState('');
      const [horasTrabajo, setHorasTrabajo] = useState('');
      const [margenNegocioPct, setMargenNegocioPct] = useState('');
      const [materiales, setMateriales] = useState<PricingMaterialItem[]>([
        {
          id: 'mat-init-1',
          nombre: '',
          cantidad: '',
          unidad: preset.unidadesMaterial[0],
          costo: 0,
        },
      ]);
      const [saving, setSaving] = useState(false);

      const handleChangeTipo = (nextTipo: EmprendimientoTipo) => {
        const nextPreset = RUBRO_PRESETS[nextTipo];
        setTipo(nextTipo);
        setUnidadTrabajo(nextPreset.unidadesTrabajo[0]);
        setMateriales((prev) =>
          prev.map((m) => ({ ...m, unidad: nextPreset.unidadesMaterial[0] }))
        );
      };

      const clearForm = () => {
        setNombreProducto('');
        setCantidadProducida('');
        setCostoHoraTrabajo('');
        setHorasTrabajo('');
        setMargenNegocioPct('');
        setMateriales([
          {
            id: `mat-${Date.now()}`,
            nombre: '',
            cantidad: '',
            unidad: preset.unidadesMaterial[0],
            costo: 0,
          },
        ]);
      };

      const addMaterial = () => {
        setMateriales((prev) => [
          ...prev,
          {
            id: `mat-${Date.now()}`,
            nombre: '',
            cantidad: '',
            unidad: preset.unidadesMaterial[0],
            costo: 0,
          },
        ]);
      };

      const updateMaterial = (
        id: string,
        field: keyof PricingMaterialItem,
        value: string | number
      ) => {
        setMateriales((prev) =>
          prev.map((m) => (m.id === id ? { ...m, [field]: value } : m))
        );
      };

      const removeMaterial = (id: string) => {
        setMateriales((prev) => prev.filter((m) => m.id !== id));
      };

      const loadSavedQuoteAsBase = (quote: SavedQuote) => {
        setTipo(quote.tipoEmprendimiento);
        setNombreProducto(quote.nombreProducto);
        setUnidadTrabajo(quote.unidadTrabajo);
        setCantidadProducida(String(quote.cantidadProducida));
        setCostoHoraTrabajo(String(quote.costoHoraTrabajo));
        setHorasTrabajo(String(quote.horasTrabajo));
        setMargenNegocioPct(String(quote.margenNegocioPct));
        setMateriales(
          quote.materiales.length > 0
            ? quote.materiales.map((m, idx) => ({
                ...m,
                id: `mat-${Date.now()}-${idx}`,
              }))
            : [
                {
                  id: `mat-${Date.now()}`,
                  nombre: 'Materiales base',
                  cantidad: '1',
                  unidad: RUBRO_PRESETS[quote.tipoEmprendimiento].unidadesMaterial[0],
                  costo: quote.costoMateriales,
                },
              ]
        );
        setShowManual(true);
      };

      const loadRubroPreset = () => {
        const p = RUBRO_PRESETS[tipo];
        setNombreProducto(p.productoEjemplo);
        setUnidadTrabajo(p.unidadesTrabajo[0]);
        setCantidadProducida(p.cantidadEjemplo);
        setCostoHoraTrabajo('12');
        setHorasTrabajo(p.horasEjemplo);
        setMargenNegocioPct('20');
        setMateriales(
          p.materialesEjemplo.map((m, idx) => ({
            ...m,
            id: `mat-${Date.now()}-${idx}`,
          }))
        );
      };

      const handleRegisterSaleFromQuote = async (quote: SavedQuote) => {
        const msg = `Vendí ${quote.nombreProducto} de S/ ${quote.precioSugeridoTotal.toFixed(2)}, gasté ${quote.costoMateriales.toFixed(2)} en materiales y trabajé ${Math.max(0.5, quote.horasTrabajo)} horas`;
        await onSendToChat(msg);
      };

      const requestPayload: PricingCalculationRequest = useMemo(
        () => ({
          tipoEmprendimiento: tipo,
          nombreProducto: nombreProducto.trim() || 'Producto',
          unidadTrabajo,
          cantidadProducida: Number(cantidadProducida) || 1,
          costoHoraTrabajo: Number(costoHoraTrabajo) || 0,
          horasTrabajo: Number(horasTrabajo) || 0,
          materiales,
          margenNegocioPct: Number(margenNegocioPct) || 0,
        }),
        [
          tipo,
          nombreProducto,
          unidadTrabajo,
          cantidadProducida,
          costoHoraTrabajo,
          horasTrabajo,
          materiales,
          margenNegocioPct,
        ]
      );

      const calc = useMemo(
        () => computePricingLocal(requestPayload),
        [requestPayload]
      );

      const hasInputs =
        Number(costoHoraTrabajo) > 0 ||
        Number(horasTrabajo) > 0 ||
        calc.costoMateriales > 0;

      const handleSave = async () => {
        if (!hasInputs) return;
        setSaving(true);
        try {
          await onSaveQuote(requestPayload);
          clearForm();
          setShowManual(false);
        } finally {
          setSaving(false);
        }
      };

      const handleSendQuoteToChat = async () => {
        if (!hasInputs) return;
        const summaryMsg = `Quiero calcular precio de ${requestPayload.cantidadProducida} ${unidadTrabajo} de ${requestPayload.nombreProducto}: mis materiales cuestan S/ ${calc.costoMateriales.toFixed(2)}, trabajo ${requestPayload.horasTrabajo} horas y mi hora vale S/ ${requestPayload.costoHoraTrabajo.toFixed(2)}.`;
        await onSendToChat(summaryMsg);
      };

      return (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-[#0A1D42]">
                Precios y Recetas
              </h2>
              <p className="text-sm text-[#4B628A]">
                Guarda tus recetas fijas y costos por rubro (tortas, arreglos de
                rosas, calzado, ropa) y úsalos cuando quieras decir &quot;la de
                siempre&quot;
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="px-3.5 py-2 text-xs font-medium text-[#0B3278] bg-[#F7FAFF] border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] hover:bg-[#EEF4FC] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Calculator className="w-3.5 h-3.5 text-[#008BF8]" />
              <span>Nueva receta fija</span>
              {showManual ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Pending Draft Waiting for Missing Costs in Chat */}
          {pendingQuoteDraft && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-950">
                  <Clock className="w-4 h-4 text-amber-700" />
                  <h3 className="text-sm font-semibold">
                    Receta recibida en el chat: {pendingQuoteDraft.nombreProducto}
                  </h3>
                </div>
                <span className="text-xs font-medium text-amber-800">
                  {RUBRO_PRESETS[pendingQuoteDraft.tipoEmprendimiento].shortLabel}{' '}
                  · {pendingQuoteDraft.cantidadProducida}{' '}
                  {pendingQuoteDraft.unidadTrabajo}
                </span>
              </div>

              <p className="text-xs text-amber-900">
                Faltan algunos costos que no mencionaste. Responde en el chat
                para completar y calcular cuánto cobrar.
              </p>

              {pendingQuoteDraft.materiales.length > 0 && (
                <div className="bg-white border border-amber-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAFF] text-[#4B628A] border-b border-[#E3ECF9]">
                      <tr>
                        <th className="py-2 px-3 font-medium">Material</th>
                        <th className="py-2 px-3 font-medium">Cantidad</th>
                        <th className="py-2 px-3 font-medium">Unidad</th>
                        <th className="py-2 px-3 font-medium text-right">
                          Costo (S/)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E3ECF9]">
                      {pendingQuoteDraft.materiales.map((mat) => (
                        <tr key={mat.id}>
                          <td className="py-2 px-3 font-medium text-[#0A1D42]">
                            {mat.nombre}
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-[#0B3278]">
                            {mat.cantidad}
                          </td>
                          <td className="py-2 px-3 text-[#4B628A]">
                            {mat.unidad}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {mat.tieneCosto ? (
                              <span className="text-emerald-700 font-medium">
                                S/ {mat.costo.toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-amber-700">
                                Pendiente en chat
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap gap-4 text-xs text-amber-900">
                <span>
                  Horas de trabajo:{' '}
                  <strong className="font-mono tabular-nums">
                    {pendingQuoteDraft.horasTrabajo > 0
                      ? `${pendingQuoteDraft.horasTrabajo} h`
                      : 'Por confirmar en chat'}
                  </strong>
                </span>
                <span>
                  Costo por hora:{' '}
                  <strong className="font-mono tabular-nums">
                    {pendingQuoteDraft.costoHoraTrabajo > 0
                      ? `S/ ${pendingQuoteDraft.costoHoraTrabajo.toFixed(2)}`
                      : 'Por confirmar en chat'}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Empty State when nothing has been quoted via chat or manual */}
          {savedQuotes.length === 0 && !pendingQuoteDraft && !showManual && (
            <div className="bg-[#F7FAFF] border border-[#C7DDFB] rounded-2xl p-8 text-center space-y-3 shadow-xs">
              <div className="w-11 h-11 rounded-xl bg-[#EEF4FC] border border-[#C7DDFB] flex items-center justify-center mx-auto">
                <MessageSquare className="w-5 h-5 text-[#008BF8]" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <p className="text-sm font-semibold text-[#0A1D42]">
                  Aún no has enviado recetas o cotizaciones
                </p>
                <p className="text-xs text-[#4B628A] leading-relaxed">
                  Pega una receta, dicta una nota de voz o sube una foto de tus
                  materiales en el chat. Kallpa ordenará tus insumos por peso
                  (kg / g) o tallas (ropa / calzado) y solo te preguntará los
                  costos que falten.
                </p>
              </div>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowManual(true)}
                  className="px-3.5 py-2 text-xs font-medium bg-white text-[#0B3278] border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] hover:bg-[#EEF4FC] transition-colors"
                >
                  Abrir ingreso manual
                </button>
              </div>
            </div>
          )}

          {/* Ordered Quotes List (from Chat Audio/Photo/Text or Manual) */}
          {savedQuotes.length > 0 && (
            <div className="space-y-4">
              {savedQuotes.map((q) => {
                const rubroLabel =
                  RUBRO_PRESETS[q.tipoEmprendimiento]?.shortLabel ||
                  q.tipoEmprendimiento;
                const semTextClass =
                  q.semaforo === 'verde'
                    ? 'text-emerald-700'
                    : q.semaforo === 'ambar'
                      ? 'text-amber-700'
                      : 'text-red-700';
                return (
                  <div
                    key={q.id}
                    className="bg-white border border-[#D5E4FA] rounded-2xl overflow-hidden shadow-xs"
                  >
                    <div className="px-4 py-3 border-b border-[#E3ECF9] flex flex-wrap items-center justify-between gap-3 bg-[#F7FAFF]">
                      <div>
                        <h3 className="text-sm font-semibold text-[#0A1D42]">
                          {q.nombreProducto}
                        </h3>
                        <p className="text-xs text-[#4B628A]">
                          {rubroLabel} · {q.cantidadProducida} {q.unidadTrabajo}{' '}
                          · {q.fechaISO}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <div className="text-right mr-1">
                          <p className="text-[11px] text-[#6B84AD] uppercase tracking-wide">
                            Precio sugerido total
                          </p>
                          <p className="text-base font-bold font-mono tabular-nums text-emerald-700">
                            S/ {q.precioSugeridoTotal.toFixed(2)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => loadSavedQuoteAsBase(q)}
                          className="px-2.5 py-1.5 text-[11px] font-medium text-[#0B3278] bg-white border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] hover:bg-[#EEF4FC] transition-colors flex items-center gap-1 whitespace-nowrap"
                        >
                          <CopyPlus className="w-3.5 h-3.5 text-[#008BF8]" />
                          Usar receta
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegisterSaleFromQuote(q)}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#008BF8] hover:bg-[#0B3278] rounded-xl transition-colors flex items-center gap-1 whitespace-nowrap"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          Registrar venta
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteQuote(q.id)}
                          aria-label={`Eliminar cotización ${q.nombreProducto}`}
                          className="p-1.5 text-[#6B84AD] hover:text-rose-700 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4">
                      {/* Ordered Materials Table */}
                      <div className="xl:col-span-7 border border-[#E3ECF9] rounded-xl overflow-hidden">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[#F7FAFF] text-[#4B628A] border-b border-[#E3ECF9]">
                            <tr>
                              <th className="py-2 px-3 font-medium">
                                Material / insumo
                              </th>
                              <th className="py-2 px-3 font-medium text-right">
                                Cantidad
                              </th>
                              <th className="py-2 px-3 font-medium">Unidad</th>
                              <th className="py-2 px-3 font-medium text-right">
                                Costo
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E3ECF9]">
                            {q.materiales.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={4}
                                  className="py-3 px-3 text-[#4B628A] text-center"
                                >
                                  Materiales totales registrados: S/{' '}
                                  {q.costoMateriales.toFixed(2)}
                                </td>
                              </tr>
                            ) : (
                              q.materiales.map((mat) => (
                                <tr key={mat.id} className="hover:bg-[#F7FAFF]">
                                  <td className="py-2 px-3 font-medium text-[#0A1D42]">
                                    {mat.nombre}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#0B3278]">
                                    {mat.cantidad}
                                  </td>
                                  <td className="py-2 px-3 text-[#4B628A]">
                                    {mat.unidad}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#0A1D42]">
                                    S/ {mat.costo.toFixed(2)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* Ordered Cost & Profit Summary */}
                      <dl className="xl:col-span-5 space-y-2 text-xs bg-[#F7FAFF] border border-[#E3ECF9] rounded-xl p-3.5">
                        <div className="flex justify-between py-1 border-b border-[#E3ECF9]">
                          <dt className="text-[#4B628A]">
                            Tu mano de obra ({q.horasTrabajo} h × S/{' '}
                            {q.costoHoraTrabajo.toFixed(2)})
                          </dt>
                          <dd className="font-mono tabular-nums font-medium text-[#0A1D42]">
                            S/ {q.costoManoObra.toFixed(2)}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#E3ECF9]">
                          <dt className="text-[#4B628A]">Total materiales</dt>
                          <dd className="font-mono tabular-nums font-medium text-[#0A1D42]">
                            S/ {q.costoMateriales.toFixed(2)}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#E3ECF9]">
                          <dt className="text-[#4B628A]">
                            Margen negocio ({q.margenNegocioPct}%)
                          </dt>
                          <dd className="font-mono tabular-nums font-medium text-[#0A1D42]">
                            S/ {q.montoMargen.toFixed(2)}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-[#E3ECF9]">
                          <dt className="text-[#4B628A]">
                            Precio por {q.unidadTrabajo}
                          </dt>
                          <dd className="font-mono tabular-nums font-semibold text-[#0A1D42]">
                            S/ {q.precioSugeridoPorUnidad.toFixed(2)}
                          </dd>
                        </div>
                        <div className="flex justify-between pt-1">
                          <dt className="font-medium text-[#0B3278]">
                            Tu hora real cobrando esto
                          </dt>
                          <dd
                            className={`font-mono tabular-nums font-semibold ${semTextClass}`}
                          >
                            S/ {q.gananciaPorHoraEfectiva.toFixed(2)} /h
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Optional Collapsible Manual Calculator */}
          {showManual && (
            <div className="space-y-4 pt-2 border-t border-[#E3ECF9]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-semibold text-[#0A1D42]">
                  Guardar receta fija o calcular precio
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={loadRubroPreset}
                    className="px-3 py-1.5 text-xs font-medium text-[#0B3278] bg-[#EEF4FC] border border-[#C7DDFB] rounded-xl hover:bg-[#008BF8] hover:text-white transition-colors"
                  >
                    Cargar ejemplo del rubro
                  </button>
                  <button
                    type="button"
                    onClick={clearForm}
                    className="px-3 py-1.5 text-xs font-medium text-[#0B3278] bg-white border border-[#D5E4FA] rounded-xl hover:border-rose-400 hover:text-rose-700 transition-colors flex items-center gap-1.5"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    Limpiar
                  </button>
                </div>
              </div>

              <div className="bg-white border border-[#D5E4FA] rounded-2xl p-4 space-y-3 shadow-xs">
                <p className="text-xs font-semibold text-[#0B3278]">
                  1. ¿Qué tipo de emprendimiento tienes?
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
                  {(Object.keys(RUBRO_PRESETS) as EmprendimientoTipo[]).map(
                    (key) => {
                      const active = tipo === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleChangeTipo(key)}
                          className={`px-3 py-2.5 text-left text-xs font-medium rounded-xl border transition-colors ${
                            active
                              ? 'bg-[#008BF8] text-white border-[#008BF8] shadow-xs'
                              : 'bg-[#F7FAFF] text-[#0B3278] border-[#E3ECF9] hover:border-[#008BF8]'
                          }`}
                        >
                          {RUBRO_PRESETS[key].label}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-7 bg-white border border-[#D5E4FA] rounded-2xl p-4 space-y-4 shadow-xs">
                  <p className="text-xs font-semibold text-[#0B3278]">
                    2. Costo de tu hora, tiempo y unidad de venta
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs text-[#4B628A]">
                        Nombre del producto o pedido
                      </span>
                      <input
                        type="text"
                        value={nombreProducto}
                        onChange={(e) => setNombreProducto(e.target.value)}
                        placeholder={preset.productoPlaceholder}
                        className="w-full h-9 px-3 text-xs border border-[#D5E4FA] rounded-xl text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[#4B628A]">Cantidad</span>
                        <input
                          type="number"
                          min="0.1"
                          step="0.1"
                          value={cantidadProducida}
                          onChange={(e) => setCantidadProducida(e.target.value)}
                          placeholder="Ej. 1"
                          className="w-full h-9 px-2.5 text-xs font-mono border border-[#D5E4FA] rounded-xl text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs text-[#4B628A]">
                          {tipo === 'comida'
                            ? 'Peso / porción'
                            : tipo === 'ropa' || tipo === 'calzado'
                              ? 'Talla'
                              : 'Unidad'}
                        </span>
                        <select
                          value={unidadTrabajo}
                          onChange={(e) => setUnidadTrabajo(e.target.value)}
                          className="w-full h-9 px-2 text-xs border border-[#D5E4FA] rounded-xl bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
                        >
                          {preset.unidadesTrabajo.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-xs text-[#4B628A]">
                        ¿Cuánto cuesta tu hora de trabajo? (S/ / hora)
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={costoHoraTrabajo}
                        onChange={(e) => setCostoHoraTrabajo(e.target.value)}
                        placeholder="Ej. 12"
                        className="w-full h-9 px-3 text-xs font-mono border border-[#D5E4FA] rounded-xl text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-xs text-[#4B628A]">
                          Horas de trabajo
                        </span>
                        <input
                          type="number"
                          min="0"
                          step="0.25"
                          value={horasTrabajo}
                          onChange={(e) => setHorasTrabajo(e.target.value)}
                          placeholder="Ej. 3"
                          className="w-full h-9 px-2.5 text-xs font-mono border border-[#D5E4FA] rounded-xl text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs text-[#4B628A]">
                          Margen extra (%)
                        </span>
                        <input
                          type="number"
                          min="0"
                          max="200"
                          step="5"
                          value={margenNegocioPct}
                          onChange={(e) => setMargenNegocioPct(e.target.value)}
                          placeholder="Ej. 20"
                          className="w-full h-9 px-2.5 text-xs font-mono border border-[#D5E4FA] rounded-xl text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#E3ECF9] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-[#0B3278]">
                        3. Materiales usados ({preset.unidadesMaterial.join(' / ')})
                      </p>
                      <button
                        type="button"
                        onClick={addMaterial}
                        className="px-2.5 py-1 text-xs font-medium text-[#008BF8] bg-[#EEF4FC] border border-[#C7DDFB] rounded-lg hover:bg-[#008BF8] hover:text-white transition-colors flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Agregar material
                      </button>
                    </div>

                    <div className="space-y-2">
                      {materiales.map((mat) => (
                        <div
                          key={mat.id}
                          className="grid grid-cols-12 gap-2 items-center"
                        >
                          <input
                            type="text"
                            value={mat.nombre}
                            onChange={(e) =>
                              updateMaterial(mat.id, 'nombre', e.target.value)
                            }
                            placeholder="Material (ej. harina, tela, suela)"
                            className="col-span-5 h-8 px-2.5 text-xs border border-[#D5E4FA] rounded-lg text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                          />
                          <input
                            type="text"
                            value={mat.cantidad}
                            onChange={(e) =>
                              updateMaterial(mat.id, 'cantidad', e.target.value)
                            }
                            placeholder="Cant."
                            className="col-span-2 h-8 px-2 text-xs font-mono border border-[#D5E4FA] rounded-lg text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                          />
                          <select
                            value={mat.unidad}
                            onChange={(e) =>
                              updateMaterial(mat.id, 'unidad', e.target.value)
                            }
                            className="col-span-2 h-8 px-1.5 text-xs border border-[#D5E4FA] rounded-lg bg-white text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
                          >
                            {preset.unidadesMaterial.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={mat.costo === 0 ? '' : mat.costo}
                            onChange={(e) =>
                              updateMaterial(
                                mat.id,
                                'costo',
                                Number(e.target.value) || 0
                              )
                            }
                            placeholder="S/"
                            className="col-span-2 h-8 px-2 text-xs font-mono border border-[#D5E4FA] rounded-lg text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8]"
                          />
                          <button
                            type="button"
                            onClick={() => removeMaterial(mat.id)}
                            aria-label="Quitar material"
                            className="col-span-1 h-8 flex items-center justify-center text-[#6B84AD] hover:text-rose-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="xl:col-span-5 bg-white border border-[#D5E4FA] rounded-2xl p-5 flex flex-col justify-between space-y-5 shadow-xs">
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-[#0A1D42]">
                      <Calculator className="w-4 h-4 text-[#008BF8]" />
                      <h3 className="text-sm font-semibold">
                        ¿Cuánto deberías cobrar?
                      </h3>
                    </div>

                    <div className="p-4 rounded-xl bg-[#EEF4FC] border border-[#C7DDFB]">
                      <p className="text-xs text-[#0B3278] font-medium">
                        Precio sugerido total ({calc.cantidadProducida}{' '}
                        {calc.unidadTrabajo})
                      </p>
                      <p className="text-3xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                        S/ {calc.precioSugeridoTotal.toFixed(2)}
                      </p>
                      <p className="text-xs text-[#4B628A] mt-1 font-mono tabular-nums">
                        Por cada {calc.unidadTrabajo}:{' '}
                        <span className="font-semibold text-[#0A1D42]">
                          S/ {calc.precioSugeridoPorUnidad.toFixed(2)}
                        </span>
                      </p>
                    </div>

                    <dl className="space-y-2 text-xs">
                      <div className="flex justify-between py-1.5 border-b border-[#E3ECF9]">
                        <dt className="text-[#4B628A]">
                          Tu trabajo ({calc.horasTrabajo} h × S/{' '}
                          {calc.costoHoraTrabajo.toFixed(2)})
                        </dt>
                        <dd className="font-mono tabular-nums font-medium text-[#0A1D42]">
                          S/ {calc.costoManoObra.toFixed(2)}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-[#E3ECF9]">
                        <dt className="text-[#4B628A]">Total materiales</dt>
                        <dd className="font-mono tabular-nums font-medium text-[#0A1D42]">
                          S/ {calc.costoMateriales.toFixed(2)}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5 border-b border-[#E3ECF9]">
                        <dt className="text-[#4B628A]">
                          Margen del negocio ({calc.margenNegocioPct}%)
                        </dt>
                        <dd className="font-mono tabular-nums font-medium text-[#0A1D42]">
                          S/ {calc.montoMargen.toFixed(2)}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-[#0B3278] font-medium">
                          Tu hora real cobrando este precio
                        </dt>
                        <dd className="font-mono tabular-nums font-semibold text-[#008BF8]">
                          S/ {calc.gananciaPorHoraEfectiva.toFixed(2)} /h
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#E3ECF9]">
                    <button
                      type="button"
                      disabled={saving || !hasInputs}
                      onClick={handleSave}
                      className="flex-1 py-2 px-3 text-xs font-medium bg-[#008BF8] text-white rounded-xl hover:bg-[#0B3278] transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {saving ? 'Guardando…' : 'Guardar cotización'}
                    </button>
                    <button
                      type="button"
                      disabled={!hasInputs}
                      onClick={handleSendQuoteToChat}
                      className="flex-1 py-2 px-3 text-xs font-medium bg-white text-[#0B3278] border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] hover:bg-[#F7FAFF] transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Enviar al chat
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      );
    }
  );
