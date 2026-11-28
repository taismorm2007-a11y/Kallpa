export type ActiveTab =
  | 'semaforo'
  | 'historial'
  | 'precios'
  | 'semana'
  | 'minka';

export type SemaforoNivel = 'verde' | 'ambar' | 'rojo';

export type InputSource =
  | 'texto'
  | 'voz'
  | 'cuadernillo'
  | 'boton'
  | 'whatsapp_txt'
  | 'webhook';

export type PaymentMethod = 'efectivo' | 'transferencia' | 'otro';

export type EmprendimientoTipo = 'comida' | 'ropa' | 'calzado' | 'otros';

export interface BusinessRecord {
  id: string;
  fechaISO: string; // YYYY-MM-DD
  hora: string; // HH:mm
  fuente: InputSource;
  metodoPago?: PaymentMethod;
  clienteNombre?: string;
  producto: string;
  ventas: number;
  gastos: number;
  gananciaNeta: number;
  horasTrabajo: number;
  horasCuidado: number;
  gananciaPorHora: number;
  semaforo: SemaforoNivel;
  textoOriginal: string;
  notas?: string;
}

export interface PendingConfirmation {
  id: string;
  fuente: InputSource;
  textoLeido: string;
  notaClaridad: string;
  producto: string;
  ventas: number;
  gastos: number;
  horasTrabajo: number;
  horasCuidado: number;
  gananciaNetaEstimada: number;
  gananciaPorHoraEstimada: number;
  semaforoEstimado: SemaforoNivel;
  createdAt: string;
}

export interface PricingMaterialItem {
  id: string;
  nombre: string;
  cantidad: string;
  unidad: string; // kg, g, m, talla, unid, etc.
  costo: number;
  tieneCosto?: boolean;
}

export interface PendingQuoteDraft {
  id: string;
  tipoEmprendimiento: EmprendimientoTipo;
  nombreProducto: string;
  unidadTrabajo: string;
  cantidadProducida: number;
  costoHoraTrabajo: number;
  horasTrabajo: number;
  margenNegocioPct: number;
  materiales: PricingMaterialItem[];
  createdAt: string;
}

export interface QuickButton {
  id: string;
  label: string;
  payload: string;
}

export interface PipelineStepTrace {
  paso: number;
  nombre: string;
  estado: 'completado' | 'pendiente_confirmacion' | 'omitido';
  detalle: string;
  datos?: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'kallpa';
  timestamp: string;
  inputType: 'text' | 'audio' | 'image' | 'button';
  text: string;
  transcript?: string;
  imageDataUrl?: string;
  audioDurationSec?: number;
  buttons?: QuickButton[];
  semaforoBadge?: {
    nivel: SemaforoNivel;
    etiqueta: string;
    gananciaPorHora: number;
  };
  pipelineTrace?: PipelineStepTrace[];
}

export type BlockCategory = 'vacio' | 'trabajo' | 'cuidado' | 'descanso';

export interface SemanaDay {
  dia: string; // Lun, Mar, Mie, Jue, Vie, Sab, Dom
  fechaLabel: string;
  bloques: {
    manana: BlockCategory;
    tarde: BlockCategory;
    noche: BlockCategory;
  };
}

export interface MinkaShift {
  id: string;
  vecina: string;
  zona: string;
  dia: string;
  horario: string;
  horas: number;
  tipo: 'ofrece' | 'solicita';
  estado: 'disponible' | 'reservado';
}

export interface RespiroCheckin {
  id: string;
  fechaISO: string;
  animo: 'bien' | 'cansada' | 'agotada';
  horasCuidado: number;
  sugerencia: string;
}

export interface PricingCalculationRequest {
  tipoEmprendimiento: EmprendimientoTipo;
  nombreProducto: string;
  unidadTrabajo: string;
  cantidadProducida: number;
  costoHoraTrabajo: number;
  horasTrabajo: number;
  materiales: PricingMaterialItem[];
  margenNegocioPct: number;
}

export interface PricingCalculationResult {
  tipoEmprendimiento: EmprendimientoTipo;
  nombreProducto: string;
  unidadTrabajo: string;
  cantidadProducida: number;
  costoHoraTrabajo: number;
  horasTrabajo: number;
  costoManoObra: number;
  costoMateriales: number;
  costoBaseTotal: number;
  margenNegocioPct: number;
  montoMargen: number;
  precioSugeridoTotal: number;
  precioSugeridoPorUnidad: number;
  gananciaTotalConPrecioSugerido: number;
  gananciaPorHoraEfectiva: number;
  semaforo: SemaforoNivel;
}

export interface SavedQuote extends PricingCalculationResult {
  id: string;
  fechaISO: string;
  materiales: PricingMaterialItem[];
}

export interface ProductSummary {
  producto: string;
  registros: number;
  ventasTotales: number;
  gastosTotales: number;
  gananciaNetaTotal: number;
  horasTotales: number;
  gananciaPorHora: number;
  semaforo: SemaforoNivel;
}

export interface DashboardSummary {
  fechaHoy: string;
  hoy: {
    ventas: number;
    gastos: number;
    gananciaNeta: number;
    horasTrabajo: number;
    horasCuidado: number;
    gananciaPorHora: number;
    semaforo: SemaforoNivel;
    registrosCount: number;
  };
  semana: {
    ventas: number;
    gastos: number;
    gananciaNeta: number;
    horasTrabajo: number;
    horasCuidado: number;
    gananciaPorHora: number;
    semaforo: SemaforoNivel;
    registrosCount: number;
    horasRecuperadasEstimadas: number;
  };
  productos: ProductSummary[];
  mejorProducto: ProductSummary | null;
  peorProducto: ProductSummary | null;
  bancoHorasMinka: number;
}

export interface WhatsAppClientMessage {
  id: string;
  fechaTexto: string;
  horaTexto: string;
  fechaISO: string;
  usuario: string;
  mensaje: string;
  esTransferencia: boolean;
  montoDetectado: number;
  medioTransferencia?: string;
  agregadoAIngresos: boolean;
}

export interface WhatsAppIntegrationState {
  accesoAutorizado: boolean;
  fechaAutorizacion?: string;
  ultimoArchivo?: string;
  mensajesClientes: WhatsAppClientMessage[];
}

export interface KallpaDatabase {
  emprendedora: {
    nombre: string;
    negocio: string;
    ciudad: string;
    regimenSugerido: string;
    tipoEmprendimiento: EmprendimientoTipo;
    onboardingCompleted: boolean;
  };
  whatsapp: WhatsAppIntegrationState;
  records: BusinessRecord[];
  pendingConfirmation: PendingConfirmation | null;
  pendingQuoteDraft: PendingQuoteDraft | null;
  messages: ChatMessage[];
  semana: SemanaDay[];
  minkaShifts: MinkaShift[];
  respiroHistory: RespiroCheckin[];
  quotes: SavedQuote[];
  lastPipelineTrace: PipelineStepTrace[];
}
