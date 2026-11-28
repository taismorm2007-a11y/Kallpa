import React, { useMemo, useRef, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Lock,
  MessageSquareText,
  PlusCircle,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  BusinessRecord,
  DashboardSummary,
  WhatsAppIntegrationState,
} from '../types/kallpa';
import {
  downloadWhatsAppClientTxt,
  getTodayDateISOClient,
} from '../utils/summaryCalc';

interface ImportStats {
  totalMensajesLeidos: number;
  mensajesConPalabraCliente: number;
  nuevosMensajesClientes: number;
  transferenciasDetectadas: number;
  nuevasTransferenciasAgregadas: number;
}

interface HistorialPanelProps {
  records: BusinessRecord[];
  summary: DashboardSummary;
  regimenSugerido: string;
  whatsapp: WhatsAppIntegrationState;
  onAuthorizeWhatsapp: (authorized: boolean) => Promise<void>;
  onImportWhatsappTxt: (
    content: string,
    fileName: string,
    autoAddTransfers: boolean
  ) => Promise<ImportStats | null>;
  onSyncWhatsappTransfer: (id: string) => Promise<void>;
  onClearWhatsappMessages: () => Promise<void>;
  onDeleteRecord: (id: string) => Promise<void>;
}

type PaymentFilter = 'todos' | 'efectivo' | 'digital';

export const HistorialPanel: React.FC<HistorialPanelProps> = React.memo(
  ({
    records,
    summary,
    regimenSugerido,
    whatsapp,
    onAuthorizeWhatsapp,
    onImportWhatsappTxt,
    onSyncWhatsappTransfer,
    onClearWhatsappMessages,
    onDeleteRecord,
  }) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [query, setQuery] = useState('');
    const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('todos');
    const [showWhatsappDrawer, setShowWhatsappDrawer] = useState(false);
    const [pastedText, setPastedText] = useState('');
    const [importing, setImporting] = useState(false);
    const [lastStats, setLastStats] = useState<ImportStats | null>(null);
    const [importError, setImportError] = useState<string | null>(null);

    const totals = useMemo(() => {
      let efectivo = 0;
      let digital = 0;
      let total = 0;
      for (const r of records) {
        total += r.ventas;
        if (r.metodoPago === 'transferencia') {
          digital += r.ventas;
        } else {
          efectivo += r.ventas;
        }
      }
      return { total, efectivo, digital };
    }, [records]);

    const filtered = useMemo(() => {
      const q = query.trim().toLowerCase();
      return records.filter((r) => {
        if (paymentFilter === 'efectivo' && r.metodoPago === 'transferencia') {
          return false;
        }
        if (paymentFilter === 'digital' && r.metodoPago !== 'transferencia') {
          return false;
        }
        if (!q) return true;
        return (
          r.producto.toLowerCase().includes(q) ||
          r.fuente.toLowerCase().includes(q) ||
          (r.clienteNombre ?? '').toLowerCase().includes(q) ||
          (r.metodoPago ?? '').toLowerCase().includes(q) ||
          r.fechaISO.includes(q)
        );
      });
    }, [records, query, paymentFilter]);

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      setImportError(null);
      setImporting(true);
      try {
        let combined = '';
        const names: string[] = [];
        for (const file of Array.from(files)) {
          names.push(file.name);
          const text = await file.text();
          combined += `${text}\n`;
        }
        e.target.value = '';
        const stats = await onImportWhatsappTxt(
          combined,
          names.join(', '),
          true
        );
        if (stats) {
          setLastStats(stats);
          setShowWhatsappDrawer(true);
        }
      } catch (err) {
        setImportError(
          err instanceof Error
            ? err.message
            : 'No se pudo leer el archivo .txt de WhatsApp.'
        );
      } finally {
        setImporting(false);
      }
    };

    const handlePasteSubmit = async () => {
      if (!pastedText.trim()) return;
      setImportError(null);
      setImporting(true);
      try {
        const stats = await onImportWhatsappTxt(
          pastedText,
          'mensajes-clientes.txt',
          true
        );
        if (stats) {
          setLastStats(stats);
          setPastedText('');
        }
      } catch (err) {
        setImportError(
          err instanceof Error
            ? err.message
            : 'Error al procesar los mensajes de WhatsApp.'
        );
      } finally {
        setImporting(false);
      }
    };

    const exportCsv = () => {
      const headers = [
        'Fecha',
        'Hora',
        'Canal',
        'Metodo_Pago',
        'Cliente',
        'Producto',
        'Ingresos_Soles',
        'Gastos_Soles',
        'Ganancia_Neta',
        'Horas_Trabajo',
        'Ganancia_Por_Hora',
      ];
      const rows = filtered.map((r) =>
        [
          r.fechaISO,
          r.hora,
          r.fuente,
          r.metodoPago || 'efectivo',
          `"${(r.clienteNombre || '').replace(/"/g, '""')}"`,
          `"${r.producto.replace(/"/g, '""')}"`,
          r.ventas.toFixed(2),
          r.gastos.toFixed(2),
          r.gananciaNeta.toFixed(2),
          r.horasTrabajo,
          r.gananciaPorHora.toFixed(2),
        ].join(',')
      );
      const csv = [headers.join(','), ...rows].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kallpa-ingresos-${summary.fechaHoy}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-[#0A1D42]">Ingresos</h2>
            <p className="text-sm text-[#4B628A]">
              Pagos en efectivo y digitales unidos automáticamente con tus
              contactos .cliente de WhatsApp y tu semáforo
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {whatsapp.mensajesClientes.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  downloadWhatsAppClientTxt(
                    whatsapp.mensajesClientes,
                    getTodayDateISOClient(0)
                  )
                }
                className="px-3.5 py-2 text-xs font-medium text-[#0B3278] bg-[#EEF4FC] border border-[#C7DDFB] rounded-xl hover:bg-[#008BF8] hover:text-white transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                Descargar .cliente (.txt)
              </button>
            )}
            <button
              type="button"
              onClick={exportCsv}
              disabled={filtered.length === 0}
              className="px-3.5 py-2 text-xs font-medium text-[#0B3278] bg-white border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] hover:bg-[#F7FAFF] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar CSV
            </button>
          </div>
        </div>

        {/* Income Summary Cards (Total, Digital, Cash) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-[#EEF4FC] border border-[#C7DDFB] rounded-xl p-4">
            <p className="text-xs font-medium text-[#0B3278]">
              Total ingresos acumulados
            </p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#008BF8] mt-1">
              S/ {totals.total.toFixed(2)}
            </p>
          </div>

          <div className="bg-white border border-[#D5E4FA] rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#4B628A]">
                Digitales y transferencias
              </p>
              <Landmark className="w-4 h-4 text-[#008BF8]" />
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#0A1D42] mt-1">
              S/ {totals.digital.toFixed(2)}
            </p>
          </div>

          <div className="bg-white border border-[#D5E4FA] rounded-xl p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#4B628A]">En efectivo</p>
              <Banknote className="w-4 h-4 text-emerald-700" />
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#0A1D42] mt-1">
              S/ {totals.efectivo.toFixed(2)}
            </p>
          </div>
        </div>

        {/* Automatic WhatsApp (.cliente) Connection Strip inside Ingresos */}
        <div className="bg-[#F7FAFF] border border-[#C7DDFB] rounded-2xl p-4 space-y-3">
          {!whatsapp.accesoAutorizado ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Lock className="w-4 h-4 text-[#008BF8] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#0A1D42]">
                    Conecta tu WhatsApp para filtrar contactos con .cliente
                  </p>
                  <p className="text-xs text-[#4B628A] mt-0.5">
                    Al autorizar, descargamos automáticamente los chats que
                    llevan .cliente o &quot;cliente&quot; y sumamos sus pagos a
                    Ingresos y Mi Semáforo.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onAuthorizeWhatsapp(true)}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#008BF8] hover:bg-[#0B3278] rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-4 h-4" />
                Autorizar WhatsApp
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="font-semibold text-[#0A1D42]">
                    WhatsApp conectado · Filtro automático .cliente
                  </span>
                  <span className="hidden sm:inline text-[#4B628A]">
                    · {whatsapp.mensajesClientes.length} mensajes filtrados
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,text/plain"
                    multiple
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#008BF8] hover:bg-[#0B3278] rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {importing ? 'Sincronizando…' : 'Sincronizar chat (.txt)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWhatsappDrawer((v) => !v)}
                    className="px-3 py-1.5 text-xs font-medium text-[#0B3278] bg-white border border-[#D5E4FA] rounded-xl hover:border-[#008BF8] transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <MessageSquareText className="w-3.5 h-3.5 text-[#008BF8]" />
                    <span>Chats .cliente</span>
                    {showWhatsappDrawer ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAuthorizeWhatsapp(false)}
                    className="text-xs text-[#4B628A] hover:text-rose-700 px-2 py-1 whitespace-nowrap"
                  >
                    Desconectar
                  </button>
                </div>
              </div>

              {importError && (
                <p role="alert" className="text-xs text-rose-700 font-medium">
                  {importError}
                </p>
              )}

              {lastStats && (
                <div className="px-3 py-2 bg-white border border-[#D5E4FA] rounded-xl text-xs text-[#0B3278] flex flex-wrap gap-4">
                  <span>
                    Chats leídos:{' '}
                    <strong className="font-mono tabular-nums">
                      {lastStats.totalMensajesLeidos}
                    </strong>
                  </span>
                  <span>
                    Contactos .cliente:{' '}
                    <strong className="font-mono tabular-nums text-[#008BF8]">
                      {lastStats.mensajesConPalabraCliente}
                    </strong>
                  </span>
                  <span>
                    Sumados a Ingresos y Semáforo:{' '}
                    <strong className="font-mono tabular-nums text-emerald-700">
                      {lastStats.nuevasTransferenciasAgregadas}
                    </strong>
                  </span>
                </div>
              )}

              {showWhatsappDrawer && (
                <div className="pt-3 border-t border-[#D5E4FA] space-y-3">
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[#4B628A]">
                      Pega líneas de chat exportado de WhatsApp (solo contactos
                      con .cliente o cliente):
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <textarea
                        rows={2}
                        value={pastedText}
                        onChange={(e) => setPastedText(e.target.value)}
                        placeholder="Ej. 27/11/2026, 10:15 - Rosa .cliente: Ya te yapeé S/ 85.00 por el arreglo floral"
                        className="flex-1 p-2.5 text-xs font-mono bg-white border border-[#D5E4FA] rounded-xl text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
                      />
                      <button
                        type="button"
                        disabled={importing || !pastedText.trim()}
                        onClick={handlePasteSubmit}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0B3278] hover:bg-[#008BF8] rounded-xl transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 self-end sm:self-stretch"
                      >
                        Unir a Ingresos
                      </button>
                    </div>
                  </div>

                  {whatsapp.mensajesClientes.length > 0 && (
                    <div className="bg-white border border-[#D5E4FA] rounded-xl overflow-hidden">
                      <div className="px-3 py-2 bg-[#EEF4FC] border-b border-[#D5E4FA] flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#0B3278]">
                          Mensajes filtrados de contactos .cliente (
                          {whatsapp.mensajesClientes.length})
                        </span>
                        <button
                          type="button"
                          onClick={onClearWhatsappMessages}
                          className="text-[#4B628A] hover:text-rose-700 font-medium"
                        >
                          Limpiar lista
                        </button>
                      </div>
                      <div className="max-h-52 overflow-y-auto divide-y divide-[#E3ECF9]">
                        {whatsapp.mensajesClientes.map((m) => (
                          <div
                            key={m.id}
                            className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold text-[#0B3278]">
                                {m.usuario}
                              </span>{' '}
                              <span className="text-[#6B84AD] font-mono tabular-nums">
                                ({m.fechaISO} {m.horaTexto})
                              </span>
                              <p className="text-[#0A1D42] truncate">
                                {m.mensaje}
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              {m.esTransferencia ? (
                                m.agregadoAIngresos ? (
                                  <span className="text-emerald-700 font-semibold font-mono tabular-nums">
                                    S/ {m.montoDetectado.toFixed(2)} · En
                                    Ingresos
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onSyncWhatsappTransfer(m.id)}
                                    className="inline-flex items-center gap-1 text-[#008BF8] hover:text-[#0B3278] font-semibold"
                                  >
                                    <PlusCircle className="w-3.5 h-3.5" />
                                    Sumar S/ {m.montoDetectado.toFixed(2)}
                                  </button>
                                )
                              ) : (
                                <span className="text-[#6B84AD]">
                                  Solo mensaje
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Search + Method Filter + Ruta Formal Strip */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="relative md:col-span-5">
            <Search className="w-4 h-4 text-[#6B84AD] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar pedido, cliente o fecha…"
              className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-[#D5E4FA] rounded-xl text-[#0A1D42] focus:outline-none focus:border-[#008BF8]"
            />
          </div>

          <div className="md:col-span-3 flex items-center gap-1 p-1 bg-[#EEF4FC] border border-[#D5E4FA] rounded-xl">
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'digital', label: 'Digital' },
                { id: 'efectivo', label: 'Efectivo' },
              ] as Array<{ id: PaymentFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setPaymentFilter(f.id)}
                className={`flex-1 py-1.5 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  paymentFilter === f.id
                    ? 'bg-[#008BF8] text-white'
                    : 'text-[#4B628A] hover:text-[#0A1D42]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="md:col-span-4 bg-[#F7FAFF] border border-[#C7DDFB] rounded-xl px-4 py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <FileSpreadsheet className="w-4 h-4 text-[#008BF8] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs text-[#4B628A] truncate">
                  Ruta Formal (SUNAT)
                </p>
                <p className="text-xs font-semibold text-[#0A1D42] truncate">
                  {regimenSugerido}
                </p>
              </div>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#0B3278] font-medium whitespace-nowrap shrink-0">
              {records.length} reg.
            </span>
          </div>
        </div>

        {/* Ledger Table */}
        <div className="bg-white border border-[#D5E4FA] rounded-2xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#4B628A]">
              {records.length === 0
                ? 'Aún no tienes ingresos registrados. Dicta un pago por voz (ej. "Pago de arreglo floral 85 soles") o sincroniza tus contactos .cliente de WhatsApp.'
                : 'No se encontraron ingresos con ese filtro.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7FAFF] border-b border-[#E3ECF9] text-[#4B628A]">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Fecha</th>
                    <th className="py-2.5 px-3 font-medium">Tipo</th>
                    <th className="py-2.5 px-3 font-medium">Origen</th>
                    <th className="py-2.5 px-3 font-medium">
                      Pedido / Concepto
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      Ingreso
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      Gastos
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      Horas
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      S/ / h
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      Acción
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3ECF9]">
                  {filtered.map((r) => {
                    const semColor =
                      r.horasTrabajo <= 0
                        ? 'text-[#6B84AD]'
                        : r.semaforo === 'verde'
                          ? 'text-emerald-700'
                          : r.semaforo === 'ambar'
                            ? 'text-amber-700'
                            : 'text-rose-700';
                    const metodoText =
                      r.metodoPago === 'transferencia' ? 'Digital' : 'Efectivo';
                    const canalText =
                      r.fuente === 'whatsapp_txt'
                        ? 'WhatsApp .cliente'
                        : r.fuente;
                    return (
                      <tr key={r.id} className="hover:bg-[#F7FAFF]">
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[#4B628A] whitespace-nowrap">
                          {r.fechaISO}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`font-medium ${
                              r.metodoPago === 'transferencia'
                                ? 'text-[#008BF8]'
                                : 'text-emerald-700'
                            }`}
                          >
                            {metodoText}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#4B628A] capitalize whitespace-nowrap">
                          {canalText}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[#0A1D42]">
                          {r.producto}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0A1D42]">
                          S/ {r.ventas.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#4B628A]">
                          S/ {r.gastos.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#4B628A]">
                          {r.horasTrabajo > 0 ? `${r.horasTrabajo}h` : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${semColor}`}
                        >
                          {r.horasTrabajo > 0
                            ? `S/ ${r.gananciaPorHora.toFixed(2)}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteRecord(r.id)}
                            aria-label={`Eliminar ingreso ${r.producto}`}
                            className="p-1 text-[#6B84AD] hover:text-rose-600 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }
);
