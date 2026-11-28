import type {
  BusinessRecord,
  ChatMessage,
  DashboardSummary,
  EmprendimientoTipo,
  KallpaDatabase,
  PendingConfirmation,
  PendingQuoteDraft,
  PipelineStepTrace,
  PricingMaterialItem,
  QuickButton,
  RespiroCheckin,
  SavedQuote,
  SemanaDay,
} from '../src/types/kallpa.ts';
import type { DetectedMaterialOcr } from './aiClient.ts';
import {
  buildRespiroSuggestion,
  evaluateFormalRoute,
  scheduleRestBlockInWeek,
} from './careRules.ts';
import {
  computeSummary,
  getCachedSummary,
  getTodayDateISO,
  readDatabase,
  writeDatabase,
} from './db.ts';
import {
  calculateProductPricing,
  getSemaforoMeta,
  round2,
  validateAndComputeBusinessRecord,
} from './financeMath.ts';
import {
  normalizeMime,
  readAndNormalizeInput,
  type NormalizedMediaInput,
} from './inputReader.ts';
import { extractIntentAndData } from './intentExtractor.ts';
import {
  formatConsultaReply,
  formatIngresoDirectoReply,
  formatPendingNotebookReply,
  formatRegistroReply,
} from './responseFormatter.ts';

export interface ProcessInputRequest extends NormalizedMediaInput {
  clientDb?: KallpaDatabase;
}

export interface KallpaChatMutations {
  addedRecord?: BusinessRecord;
  addedQuote?: SavedQuote;
  addedRespiro?: RespiroCheckin;
  changedSemanaDay?: SemanaDay;
  profileUpdated?: boolean;
  draftsChanged?: boolean;
}

export interface ProcessInputResult {
  replyMessage: ChatMessage;
  userMessage: ChatMessage;
  summary: DashboardSummary;
  db: KallpaDatabase;
  pipelineTrace: PipelineStepTrace[];
  mutations: KallpaChatMutations;
}

function getCurrentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;
}

function normalizeLabel(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function mapDetectedMaterials(
  detected: DetectedMaterialOcr[],
  fallbackTotalGastos: number,
  fallbackUnit: string
): PricingMaterialItem[] {
  if (detected.length > 0) {
    return detected.map((m, idx) => {
      const hasCost = Boolean(m.tiene_costo) && m.costo_soles > 0;
      return {
        id: `mat-${Date.now()}-${idx}`,
        nombre: m.nombre.trim() || `Material ${idx + 1}`,
        cantidad: m.cantidad.trim() || '1',
        unidad: m.unidad.trim() || 'unid',
        costo: hasCost ? round2(m.costo_soles) : 0,
        tieneCosto: hasCost,
      };
    });
  }

  if (fallbackTotalGastos > 0) {
    return [
      {
        id: `mat-${Date.now()}-0`,
        nombre: 'Materiales e insumos',
        cantidad: '1',
        unidad: fallbackUnit || 'lote',
        costo: round2(fallbackTotalGastos),
        tieneCosto: true,
      },
    ];
  }

  return [];
}

function mergeMaterialsIntoDraft(
  existing: PricingMaterialItem[],
  incoming: DetectedMaterialOcr[]
): PricingMaterialItem[] {
  const updated = existing.map((item) => ({ ...item }));
  const unmatchedIncoming: DetectedMaterialOcr[] = [];

  for (const inc of incoming) {
    const incCost = round2(inc.costo_soles);
    if (!inc.tiene_costo && incCost <= 0) continue;

    const incKey = normalizeLabel(inc.nombre);
    const matched = updated.find((item) => {
      const itemKey = normalizeLabel(item.nombre);
      return (
        incKey.length > 0 &&
        (itemKey.includes(incKey) || incKey.includes(itemKey))
      );
    });

    if (matched) {
      matched.costo = incCost;
      matched.tieneCosto = true;
    } else {
      unmatchedIncoming.push(inc);
    }
  }

  // Assign any remaining numeric answers sequentially to missing items
  if (unmatchedIncoming.length > 0) {
    const stillMissing = updated.filter((m) => !m.tieneCosto);
    unmatchedIncoming.forEach((inc, idx) => {
      if (idx < stillMissing.length) {
        stillMissing[idx].costo = round2(inc.costo_soles);
        stillMissing[idx].tieneCosto = true;
      } else {
        updated.push({
          id: `mat-${Date.now()}-${idx}`,
          nombre: inc.nombre || `Material adicional`,
          cantidad: inc.cantidad || '1',
          unidad: inc.unidad || 'unid',
          costo: round2(inc.costo_soles),
          tieneCosto: true,
        });
      }
    });
  }

  return updated;
}

function buildQuoteMissingPrompt(draft: PendingQuoteDraft): {
  replyText: string;
  buttons: QuickButton[];
  missingMaterialsCount: number;
} {
  const missingMats = draft.materiales.filter((m) => !m.tieneCosto);
  const pricedMats = draft.materiales.filter((m) => m.tieneCosto);
  const needsTimeOrRate =
    draft.horasTrabajo <= 0 || draft.costoHoraTrabajo <= 0;

  const lines: string[] = [
    `¡Anoté tu receta/pedido de "${draft.nombreProducto}" (${draft.cantidadProducida} ${draft.unidadTrabajo})!`,
  ];

  if (pricedMats.length > 0) {
    lines.push(
      `Ya tengo el costo de: ${pricedMats
        .map((m) => `${m.nombre} (S/ ${m.costo.toFixed(2)})`)
        .join(', ')}.`
    );
  }

  if (missingMats.length > 0) {
    lines.push(
      'Por favor dime el costo (en S/) de estos materiales que no mencionaste:'
    );
    missingMats.forEach((m) => {
      lines.push(`• ${m.cantidad} ${m.unidad} de ${m.nombre}: ¿S/ ?`);
    });
  }

  if (needsTimeOrRate) {
    const timeParts: string[] = [];
    if (draft.horasTrabajo <= 0) timeParts.push('cuántas horas te toma');
    if (draft.costoHoraTrabajo <= 0)
      timeParts.push('cuánto cuesta tu hora de trabajo');
    lines.push(
      `También indícame ${timeParts.join(' y ')} (ej. "3 horas y mi hora vale S/ 14").`
    );
  }

  const buttons: QuickButton[] = [];
  if (missingMats.length === 0 && needsTimeOrRate) {
    buttons.push({
      id: 'b-default-time',
      label: 'Usar S/ 12/h y 2 horas',
      payload: 'Usar S/ 12/h y 2 horas',
    });
  }
  buttons.push({
    id: 'b-cancel-quote',
    label: 'Cancelar cotización',
    payload: 'Cancelar cotización',
  });

  return {
    replyText: lines.join('\n'),
    buttons,
    missingMaterialsCount: missingMats.length,
  };
}

function finalizeAndSaveQuote(
  db: KallpaDatabase,
  draft: PendingQuoteDraft,
  todayISO: string
): {
  savedQuote: SavedQuote;
  replyText: string;
  buttons: QuickButton[];
  semaforoBadge: ChatMessage['semaforoBadge'];
} {
  const pricing = calculateProductPricing({
    tipoEmprendimiento: draft.tipoEmprendimiento,
    nombreProducto: draft.nombreProducto,
    unidadTrabajo: draft.unidadTrabajo,
    cantidadProducida: draft.cantidadProducida,
    costoHoraTrabajo: draft.costoHoraTrabajo,
    horasTrabajo: draft.horasTrabajo,
    materiales: draft.materiales,
    margenNegocioPct: draft.margenNegocioPct,
  });

  const savedQuote: SavedQuote = {
    ...pricing,
    id: `quote-${Date.now()}`,
    fechaISO: todayISO,
    materiales: draft.materiales.map((m) => ({ ...m, tieneCosto: true })),
  };

  db.quotes.unshift(savedQuote);
  db.pendingQuoteDraft = null;
  db.emprendedora.tipoEmprendimiento = draft.tipoEmprendimiento;

  const meta = getSemaforoMeta(pricing.semaforo);
  const materialLines = savedQuote.materiales
    .map((m) => `  - ${m.cantidad} ${m.unidad} ${m.nombre}: S/ ${m.costo.toFixed(2)}`)
    .join('\n');

  const replyText =
    `Cotización ordenada para "${pricing.nombreProducto}" (${pricing.cantidadProducida} ${pricing.unidadTrabajo}):\n` +
    (materialLines ? `• Materiales:\n${materialLines}\n` : '') +
    `• Total materiales: S/ ${pricing.costoMateriales.toFixed(2)}\n` +
    `• Tu trabajo (${pricing.horasTrabajo} h × S/ ${pricing.costoHoraTrabajo.toFixed(2)}): S/ ${pricing.costoManoObra.toFixed(2)}\n` +
    `• Margen del negocio (${pricing.margenNegocioPct}%): S/ ${pricing.montoMargen.toFixed(2)}\n` +
    `💰 Deberías cobrar: S/ ${pricing.precioSugeridoTotal.toFixed(2)} en total` +
    (pricing.cantidadProducida > 1
      ? ` (S/ ${pricing.precioSugeridoPorUnidad.toFixed(2)} por ${pricing.unidadTrabajo})`
      : '') +
    `.\n${meta.icon} Tu hora quedaría en S/ ${pricing.gananciaPorHoraEfectiva.toFixed(2)}/h. Ya lo ordené en tu pestaña Precios.`;

  return {
    savedQuote,
    replyText,
    buttons: [
      { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      {
        id: 'b-sem',
        label: '¿Cómo voy en la semana?',
        payload: '¿Estoy ganando en la semana?',
      },
      {
        id: 'b-prod',
        label: '¿Qué conviene vender?',
        payload: '¿Qué producto me conviene vender más?',
      },
    ],
    semaforoBadge: {
      nivel: pricing.semaforo,
      etiqueta: meta.label,
      gananciaPorHora: pricing.gananciaPorHoraEfectiva,
    },
  };
}

export async function processKallpaInput(
  req: ProcessInputRequest
): Promise<ProcessInputResult> {
  const isStateless = Boolean(req.clientDb);
  const db: KallpaDatabase = req.clientDb
    ? structuredClone(req.clientDb)
    : readDatabase();
  if (!Array.isArray(db.records)) db.records = [];
  if (!Array.isArray(db.quotes)) db.quotes = [];
  if (!Array.isArray(db.messages)) db.messages = [];
  if (!Array.isArray(db.semana)) db.semana = [];
  if (!Array.isArray(db.minkaShifts)) db.minkaShifts = [];
  if (!Array.isArray(db.respiroHistory)) db.respiroHistory = [];
  if (!Array.isArray(db.lastPipelineTrace)) db.lastPipelineTrace = [];

  const mutations: KallpaChatMutations = {};
  const nowHHMM = getCurrentTimeHHMM();
  const todayISO = getTodayDateISO(0);

  // PASO 1: Entrada
  const step1Trace: PipelineStepTrace = {
    paso: 1,
    nombre:
      req.channel === 'whatsapp_webhook'
        ? 'Entrada Webhook WhatsApp'
        : 'Entrada Chat App Kallpa',
    estado: 'completado',
    detalle: `Canal ${req.channel} recibió entrada tipo "${req.inputType}".`,
    datos: {
      canal: req.channel,
      tipo: req.inputType,
    },
  };

  // PASO 2: Transcripción / Lectura de entrada (validación temprana + audio/OCR si aplica)
  const step2Result = await readAndNormalizeInput(req);
  const normalizedText = step2Result.normalizedText;

  const userMessage: ChatMessage = {
    id: `msg-u-${Date.now()}`,
    sender: 'user',
    timestamp: nowHHMM,
    inputType: req.inputType === 'button' ? 'button' : req.inputType,
    text:
      req.inputType === 'audio'
        ? `🎤 Nota de voz (${req.audioDurationSec ?? 4}s): "${normalizedText}"`
        : req.inputType === 'image'
          ? `📷 Foto enviada${req.text ? `: ${req.text}` : ''}`
          : normalizedText,
    transcript: req.inputType === 'audio' ? normalizedText : undefined,
    imageDataUrl:
      req.inputType === 'image' && req.imageBase64
        ? req.imageBase64.startsWith('data:')
          ? req.imageBase64
          : `data:${normalizeMime(req.imageMimeType, 'image/jpeg')};base64,${req.imageBase64}`
        : undefined,
    audioDurationSec: req.audioDurationSec,
  };

  // Atajo directo para recetas fijas guardadas ("es la misma receta de tortas", "el arreglo de rosas de siempre")
  const normInput = normalizeLabel(normalizedText);
  const asksFixedRecipe =
    db.quotes.length > 0 &&
    (normInput.includes('de siempre') ||
      normInput.includes('misma receta') ||
      normInput.includes('receta fija') ||
      normInput.includes('como siempre'));

  let matchedFixedQuote: SavedQuote | undefined;
  if (asksFixedRecipe) {
    const tokens = normInput
      .split(/[^a-z0-9]+/)
      .filter(
        (t) =>
          t.length >= 4 &&
          ![
            'misma',
            'receta',
            'siempre',
            'como',
            'costo',
            'precio',
            'para',
            'esta',
            'otra',
          ].includes(t)
      );
    matchedFixedQuote =
      db.quotes.find((q) => {
        const qName = normalizeLabel(q.nombreProducto);
        return tokens.some((tok) => qName.includes(tok));
      }) ?? db.quotes[0];
  }

  // PASO 3: Extracción (atajo rápido o IA) + Cálculo Determinístico en TypeScript
  const extraction = matchedFixedQuote
    ? {
        intent: {
          intencion: 'consulta' as const,
          nombre_usuaria: '',
          nombre_negocio: '',
          ciudad_negocio: '',
          producto: matchedFixedQuote.nombreProducto,
          ventas_soles: matchedFixedQuote.precioSugeridoTotal,
          gastos_soles: matchedFixedQuote.costoMateriales,
          horas_trabajo: matchedFixedQuote.horasTrabajo,
          horas_cuidado: 0,
          costo_hora_trabajo: matchedFixedQuote.costoHoraTrabajo,
          cantidad_producida: matchedFixedQuote.cantidadProducida,
          margen_pct: matchedFixedQuote.margenNegocioPct,
          tipo_emprendimiento: matchedFixedQuote.tipoEmprendimiento,
          unidad_trabajo: matchedFixedQuote.unidadTrabajo,
          metodo_pago: 'no_menciona' as const,
          materiales_detectados: [],
          estado_animo: 'no_menciona' as const,
          tipo_consulta: 'general' as const,
          periodo: 'hoy' as const,
          dia_descanso: '',
        },
        usedFastShortcut: true,
        usedFallback: false,
      }
    : await extractIntentAndData(normalizedText, {
        hasPendingConfirmation: Boolean(db.pendingConfirmation),
        pendingQuoteDraft: db.pendingQuoteDraft,
        onboardingCompleted: db.emprendedora.onboardingCompleted,
      });
  const extracted = extraction.intent;

  // Si la usuaria incluyó datos de perfil en este mensaje y aún no se había completado
  if (
    !db.emprendedora.onboardingCompleted &&
    (extracted.nombre_usuaria ||
      extracted.nombre_negocio ||
      extracted.ciudad_negocio)
  ) {
    if (extracted.nombre_usuaria.trim()) {
      db.emprendedora.nombre = extracted.nombre_usuaria.trim().slice(0, 60);
    }
    if (extracted.nombre_negocio.trim()) {
      db.emprendedora.negocio = extracted.nombre_negocio.trim().slice(0, 80);
    }
    if (extracted.ciudad_negocio.trim()) {
      db.emprendedora.ciudad = extracted.ciudad_negocio.trim().slice(0, 60);
    }
    if (extracted.tipo_emprendimiento) {
      db.emprendedora.tipoEmprendimiento = extracted.tipo_emprendimiento;
    }
    db.emprendedora.onboardingCompleted = true;
    mutations.profileUpdated = true;
  }

  let replyText = '';
  let buttons: QuickButton[] = [];
  let semaforoBadge: ChatMessage['semaforoBadge'] | undefined;
  let step3Trace: PipelineStepTrace;
  let step4Trace: PipelineStepTrace;

  const currentSummary = isStateless
    ? computeSummary(db)
    : getCachedSummary(db);

  if (matchedFixedQuote) {
    const q = matchedFixedQuote;
    const matLines = q.materiales
      .slice(0, 6)
      .map((m) => `  - ${m.cantidad} ${m.unidad} ${m.nombre}: S/ ${m.costo.toFixed(2)}`)
      .join('\n');
    const meta = getSemaforoMeta(q.semaforo);
    replyText =
      `Aquí tienes tu receta fija de "${q.nombreProducto}" (${q.cantidadProducida} ${q.unidadTrabajo}):\n` +
      (matLines ? `• Ingredientes / materiales:\n${matLines}\n` : '') +
      `• Total materiales: S/ ${q.costoMateriales.toFixed(2)} · Tiempo: ${q.horasTrabajo} h\n` +
      `💰 Precio sugerido: S/ ${q.precioSugeridoTotal.toFixed(2)} (${meta.icon} S/ ${q.gananciaPorHoraEfectiva.toFixed(2)}/h).`;
    buttons = [
      {
        id: 'b-log-fixed',
        label: `Registrar venta (S/ ${q.precioSugeridoTotal.toFixed(0)})`,
        payload: `Vendí ${q.nombreProducto} de S/ ${q.precioSugeridoTotal.toFixed(2)}, gasté ${q.costoMateriales.toFixed(2)} en materiales y trabajé ${Math.max(0.5, q.horasTrabajo)} horas`,
      },
      {
        id: 'b-hoy',
        label: '¿Cuánto gané hoy?',
        payload: '¿Cuánto gané hoy?',
      },
    ];
    semaforoBadge = {
      nivel: q.semaforo,
      etiqueta: meta.label,
      gananciaPorHora: q.gananciaPorHoraEfectiva,
    };
    step3Trace = {
      paso: 3,
      nombre: 'Receta fija recuperada de Precios y Recetas',
      estado: 'completado',
      detalle: `Se recuperó "${q.nombreProducto}" con sus costos guardados.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Lectura de receta fija',
      estado: 'completado',
      detalle: 'Lista para registrar venta o ajustar costos.',
    };
  } else if (extracted.intencion === 'onboarding_perfil') {
    const nombre = extracted.nombre_usuaria.trim();
    const negocio = extracted.nombre_negocio.trim();
    const ciudad = extracted.ciudad_negocio.trim();

    if (nombre) db.emprendedora.nombre = nombre.slice(0, 60);
    if (negocio) db.emprendedora.negocio = negocio.slice(0, 80);
    if (ciudad) db.emprendedora.ciudad = ciudad.slice(0, 60);
    db.emprendedora.onboardingCompleted = true;
    mutations.profileUpdated = true;

    const saludo = db.emprendedora.nombre
      ? `¡Mucho gusto, ${db.emprendedora.nombre}!`
      : '¡Listo!';
    const detalles = [
      db.emprendedora.negocio ? `Negocio: ${db.emprendedora.negocio}` : null,
      db.emprendedora.ciudad ? `Lugar: ${db.emprendedora.ciudad}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    replyText =
      `${saludo} Ya completé tus datos automáticamente${detalles ? ` (${detalles})` : ''}. No te los volveré a pedir.\n` +
      'Ahora puedes pasarme tus ventas o pegar/dictar una receta para calcular cuánto cobrar.';
    buttons = [
      { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      {
        id: 'b-sem',
        label: '¿Cómo voy en la semana?',
        payload: '¿Estoy ganando en la semana?',
      },
    ];
    step3Trace = {
      paso: 3,
      nombre: 'Registro único de perfil y negocio',
      estado: 'completado',
      detalle: 'Datos del negocio extraídos sin inventar información.',
    };
    step4Trace = {
      paso: 4,
      nombre: 'Perfil actualizado en JSON',
      estado: 'completado',
      detalle: 'Banner principal rellenado automáticamente.',
    };
  } else if (
    extracted.intencion === 'confirmar_pendiente' &&
    db.pendingConfirmation
  ) {
    const draft = db.pendingConfirmation;
    const calc = validateAndComputeBusinessRecord(draft);

    if (!calc.valid) {
      step3Trace = {
        paso: 3,
        nombre: 'Validación de borrador pendiente',
        estado: 'pendiente_confirmacion',
        detalle: calc.reason ?? 'Faltan horas de trabajo mayores a 0.',
      };
      step4Trace = {
        paso: 4,
        nombre: 'Guardado en pausa',
        estado: 'omitido',
        detalle: 'Se pidió completar las horas de trabajo.',
      };
      replyText = `${calc.reason} Por ejemplo: "Trabajé 3 horas".`;
      buttons = [{ id: 'b-cancel', label: 'Cancelar', payload: 'Cancelar' }];
    } else {
      const newRec: BusinessRecord = {
        id: `rec-${Date.now()}`,
        fechaISO: todayISO,
        hora: nowHHMM,
        fuente: draft.fuente,
        producto: calc.producto,
        ventas: calc.ventas,
        gastos: calc.gastos,
        gananciaNeta: calc.gananciaNeta,
        horasTrabajo: calc.horasTrabajo,
        horasCuidado: calc.horasCuidado,
        gananciaPorHora: calc.gananciaPorHora,
        semaforo: calc.semaforo,
        textoOriginal: draft.textoLeido,
      };
      db.records.unshift(newRec);
      db.pendingConfirmation = null;
      mutations.addedRecord = newRec;
      mutations.draftsChanged = true;

      const respiroMsg = buildRespiroSuggestion(
        newRec.horasTrabajo,
        newRec.horasCuidado,
        'no_menciona',
        round2(currentSummary.semana.gananciaNeta + newRec.gananciaNeta)
      );
      const formatted = formatRegistroReply(newRec, true, respiroMsg);
      replyText = formatted.text;
      buttons = formatted.buttons;
      semaforoBadge = {
        nivel: newRec.semaforo,
        etiqueta: getSemaforoMeta(newRec.semaforo).label,
        gananciaPorHora: newRec.gananciaPorHora,
      };

      step3Trace = {
        paso: 3,
        nombre: 'Confirmación y cálculo determinístico en código',
        estado: 'completado',
        detalle: `Atajo directo + cálculo en código: S/ ${newRec.gananciaNeta.toFixed(2)} netos y S/ ${newRec.gananciaPorHora.toFixed(2)}/h.`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Guardado en JSON (kallpa-db.json)',
        estado: 'completado',
        detalle: `Registro ${newRec.id} guardado y caché de resumen actualizado.`,
      };
    }
  } else if (
    extracted.intencion === 'corregir_pendiente' &&
    db.pendingConfirmation
  ) {
    step3Trace = {
      paso: 3,
      nombre: 'Atajo de corrección manual',
      estado: 'pendiente_confirmacion',
      detalle: 'Esperando que la emprendedora envíe los números corregidos.',
    };
    step4Trace = {
      paso: 4,
      nombre: 'Guardado en pausa',
      estado: 'omitido',
      detalle: 'Sin cambios hasta recibir los montos corregidos.',
    };
    replyText = `Perfecto, dime por texto o voz los datos correctos de "${db.pendingConfirmation.producto}". Por ejemplo: "Ventas 95 soles, gastos 35 soles, trabajé 4 horas".`;
    buttons = [{ id: 'b-cancel', label: 'Cancelar lectura', payload: 'Cancelar' }];
  } else if (
    extracted.intencion === 'cancelar_pendiente' &&
    (db.pendingConfirmation || db.pendingQuoteDraft)
  ) {
    db.pendingConfirmation = null;
    db.pendingQuoteDraft = null;
    mutations.draftsChanged = true;
    step3Trace = {
      paso: 3,
      nombre: 'Borrador descartado (atajo directo)',
      estado: 'completado',
      detalle: 'La emprendedora canceló el borrador pendiente.',
    };
    step4Trace = {
      paso: 4,
      nombre: 'Limpieza de borrador en JSON',
      estado: 'completado',
      detalle: 'Se limpió el borrador pendiente sin modificar registros.',
    };
    replyText =
      'Descartado. Cuando quieras, envíame una nueva foto, nota de voz, receta o mensaje con tus ventas.';
    buttons = [
      { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      {
        id: 'b-sem',
        label: '¿Cómo voy en la semana?',
        payload: '¿Estoy ganando en la semana?',
      },
    ];
  } else if (
    extracted.intencion === 'completar_cotizacion' &&
    db.pendingQuoteDraft
  ) {
    const draft = db.pendingQuoteDraft;
    const mergedMaterials = mergeMaterialsIntoDraft(
      draft.materiales,
      extracted.materiales_detectados
    );
    const updatedDraft: PendingQuoteDraft = {
      ...draft,
      materiales: mergedMaterials,
      horasTrabajo:
        extracted.horas_trabajo > 0
          ? extracted.horas_trabajo
          : draft.horasTrabajo,
      costoHoraTrabajo:
        extracted.costo_hora_trabajo > 0
          ? extracted.costo_hora_trabajo
          : draft.costoHoraTrabajo,
      margenNegocioPct:
        extracted.margen_pct > 0 ? extracted.margen_pct : draft.margenNegocioPct,
    };

    const missingMats = updatedDraft.materiales.filter((m) => !m.tieneCosto);
    const needsTimeOrRate =
      updatedDraft.horasTrabajo <= 0 || updatedDraft.costoHoraTrabajo <= 0;

    if (missingMats.length > 0 || needsTimeOrRate) {
      db.pendingQuoteDraft = updatedDraft;
      mutations.draftsChanged = true;
      const prompt = buildQuoteMissingPrompt(updatedDraft);
      replyText = prompt.replyText;
      buttons = prompt.buttons;
      step3Trace = {
        paso: 3,
        nombre: 'Actualización de materiales pendientes',
        estado: 'pendiente_confirmacion',
        detalle: `Aún faltan ${missingMats.length} costo(s) de material o datos de tiempo/hora.`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Borrador de cotización actualizado',
        estado: 'pendiente_confirmacion',
        detalle: 'Esperando respuesta con costos faltantes.',
      };
    } else {
      const done = finalizeAndSaveQuote(db, updatedDraft, todayISO);
      mutations.addedQuote = done.savedQuote;
      mutations.draftsChanged = true;
      mutations.profileUpdated = true;
      replyText = done.replyText;
      buttons = done.buttons;
      semaforoBadge = done.semaforoBadge;
      step3Trace = {
        paso: 3,
        nombre: 'Cálculo determinístico de receta y precio en código',
        estado: 'completado',
        detalle: `Precio sugerido = S/ ${done.savedQuote.precioSugeridoTotal.toFixed(2)}.`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Cotización ordenada guardada en Precios',
        estado: 'completado',
        detalle: `Cotización ${done.savedQuote.id} guardada en data/kallpa-db.json.`,
      };
    }
  } else if (
    extracted.intencion === 'cotizar_precio' ||
    (req.inputType === 'image' && step2Result.visionDraft?.es_receta_o_cotizacion)
  ) {
    const vd = step2Result.visionDraft;
    const tipo: EmprendimientoTipo =
      (vd?.es_receta_o_cotizacion ? vd.tipo_emprendimiento : undefined) ||
      extracted.tipo_emprendimiento ||
      db.emprendedora.tipoEmprendimiento ||
      'comida';
    const defaultUnit =
      tipo === 'comida' ? 'kg' : tipo === 'ropa' ? 'Talla M' : 'Talla 38';

    const rawMaterials =
      vd?.es_receta_o_cotizacion && vd.materiales_detectados.length > 0
        ? vd.materiales_detectados
        : extracted.materiales_detectados;

    const gastosFallback = vd?.gastos_soles || extracted.gastos_soles || 0;
    const unidadTrabajo =
      (vd?.es_receta_o_cotizacion ? vd.unidad_trabajo : undefined) ||
      extracted.unidad_trabajo ||
      defaultUnit;

    const mappedMaterials = mapDetectedMaterials(
      rawMaterials,
      gastosFallback,
      unidadTrabajo
    );

    const draft: PendingQuoteDraft = {
      id: `qdraft-${Date.now()}`,
      tipoEmprendimiento: tipo,
      nombreProducto:
        (vd?.es_receta_o_cotizacion ? vd.producto : undefined) ||
        extracted.producto ||
        'Receta / Pedido',
      unidadTrabajo,
      cantidadProducida: Math.max(
        1,
        (vd?.es_receta_o_cotizacion ? vd.cantidad_producida : 0) ||
          extracted.cantidad_producida ||
          1
      ),
      costoHoraTrabajo:
        (vd?.es_receta_o_cotizacion ? vd.costo_hora_trabajo : 0) ||
        extracted.costo_hora_trabajo ||
        0,
      horasTrabajo:
        (vd?.es_receta_o_cotizacion ? vd.horas_trabajo : 0) ||
        extracted.horas_trabajo ||
        0,
      margenNegocioPct:
        extracted.margen_pct > 0 ? extracted.margen_pct : 20,
      materiales: mappedMaterials,
      createdAt: new Date().toISOString(),
    };

    const missingMats = draft.materiales.filter((m) => !m.tieneCosto);
    const needsTimeOrRate =
      draft.horasTrabajo <= 0 || draft.costoHoraTrabajo <= 0;

    if (
      draft.materiales.length === 0 &&
      gastosFallback === 0
    ) {
      db.pendingQuoteDraft = draft;
      mutations.draftsChanged = true;
      replyText =
        `Para calcular cuánto cobrar por "${draft.nombreProducto}", dime o pega la lista de materiales que usas (con su costo en S/), cuántas horas trabajas y cuánto cuesta tu hora.`;
      buttons = [
        {
          id: 'b-cancel-q',
          label: 'Cancelar cotización',
          payload: 'Cancelar cotización',
        },
      ];
      step3Trace = {
        paso: 3,
        nombre: 'Solicitud de materiales para cotización',
        estado: 'pendiente_confirmacion',
        detalle: 'No se detectaron materiales con costo todavía.',
      };
      step4Trace = {
        paso: 4,
        nombre: 'Borrador en espera',
        estado: 'pendiente_confirmacion',
        detalle: 'Esperando materiales y costos desde el chat.',
      };
    } else if (missingMats.length > 0 || needsTimeOrRate) {
      // SOLO pregunta por los materiales que no mencionaron costo (y tiempo/hora si falta)
      db.pendingQuoteDraft = draft;
      mutations.draftsChanged = true;
      const prompt = buildQuoteMissingPrompt(draft);
      replyText = prompt.replyText;
      buttons = prompt.buttons;
      step3Trace = {
        paso: 3,
        nombre: 'Detección de receta y materiales faltantes de costo',
        estado: 'pendiente_confirmacion',
        detalle: `Se detectaron ${draft.materiales.length} materiales (${missingMats.length} sin costo indicado).`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Borrador de receta guardado en pendingQuoteDraft',
        estado: 'pendiente_confirmacion',
        detalle: 'Se reenvió pregunta solo por los costos faltantes.',
      };
    } else {
      const done = finalizeAndSaveQuote(db, draft, todayISO);
      mutations.addedQuote = done.savedQuote;
      mutations.draftsChanged = true;
      mutations.profileUpdated = true;
      replyText = done.replyText;
      buttons = done.buttons;
      semaforoBadge = done.semaforoBadge;
      step3Trace = {
        paso: 3,
        nombre: 'Cálculo de precio por rubro y materiales en código',
        estado: 'completado',
        detalle: `Precio sugerido = S/ ${done.savedQuote.precioSugeridoTotal.toFixed(2)} (${done.savedQuote.tipoEmprendimiento}, ${done.savedQuote.unidadTrabajo}).`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Cotización ordenada guardada en Precios',
        estado: 'completado',
        detalle: `Cotización ${done.savedQuote.id} guardada en data/kallpa-db.json.`,
      };
    }
  } else if (
    req.inputType === 'image' &&
    step2Result.visionDraft &&
    (step2Result.visionDraft.numeros_poco_claros ||
      (step2Result.visionDraft.ventas_soles === 0 &&
        step2Result.visionDraft.horas_trabajo === 0))
  ) {
    const vd = step2Result.visionDraft;
    const previewCalc = validateAndComputeBusinessRecord({
      producto: vd.producto || 'Apuntes de cuadernillo',
      ventas: vd.ventas_soles,
      gastos: vd.gastos_soles,
      horasTrabajo: vd.horas_trabajo,
      horasCuidado: vd.horas_cuidado,
    });

    const draft: PendingConfirmation = {
      id: `draft-${Date.now()}`,
      fuente: 'cuadernillo',
      textoLeido: vd.texto_leido,
      notaClaridad: vd.nota_claridad,
      producto: previewCalc.producto,
      ventas: previewCalc.ventas,
      gastos: previewCalc.gastos,
      horasTrabajo: previewCalc.horasTrabajo,
      horasCuidado: previewCalc.horasCuidado,
      gananciaNetaEstimada: previewCalc.gananciaNeta,
      gananciaPorHoraEstimada: previewCalc.gananciaPorHora,
      semaforoEstimado: previewCalc.semaforo,
      createdAt: new Date().toISOString(),
    };
    db.pendingConfirmation = draft;
    mutations.draftsChanged = true;

    const formatted = formatPendingNotebookReply(draft);
    replyText = formatted.text;
    buttons = formatted.buttons;

    step3Trace = {
      paso: 3,
      nombre: 'Validación de lectura de cuadernillo',
      estado: 'pendiente_confirmacion',
      detalle: `Baja confianza en números (${vd.nota_claridad}). Se pide confirmación antes de guardar.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Borrador pendiente en espera',
      estado: 'pendiente_confirmacion',
      detalle: 'Guardado temporal en pendingConfirmation.',
    };
  } else if (extracted.intencion === 'registro_ingreso') {
    const metodoPago =
      extracted.metodo_pago === 'transferencia' ? 'transferencia' : 'efectivo';
    const calc = validateAndComputeBusinessRecord({
      producto: extracted.producto || 'Pago de pedido',
      ventas: extracted.ventas_soles,
      gastos: extracted.gastos_soles,
      horasTrabajo: extracted.horas_trabajo,
      horasCuidado: extracted.horas_cuidado,
      allowZeroHours: true,
    });

    if (!calc.valid) {
      step3Trace = {
        paso: 3,
        nombre: 'Validación de ingreso directo',
        estado: 'pendiente_confirmacion',
        detalle: calc.reason ?? 'Faltó indicar el monto del pago recibido.',
      };
      step4Trace = {
        paso: 4,
        nombre: 'Guardado omitido',
        estado: 'omitido',
        detalle: 'Se pidió indicar el monto en soles.',
      };
      replyText =
        'No escuché el monto del pago. Dime por ejemplo: "Pago de arreglo floral de 85 soles en efectivo".';
      buttons = [
        { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      ];
    } else {
      const newRec: BusinessRecord = {
        id: `rec-${Date.now()}`,
        fechaISO: todayISO,
        hora: nowHHMM,
        fuente: step2Result.source,
        metodoPago,
        producto: calc.producto,
        ventas: calc.ventas,
        gastos: calc.gastos,
        gananciaNeta: calc.gananciaNeta,
        horasTrabajo: calc.horasTrabajo,
        horasCuidado: calc.horasCuidado,
        gananciaPorHora: calc.gananciaPorHora,
        semaforo: calc.semaforo,
        textoOriginal: normalizedText,
      };
      db.records.unshift(newRec);
      db.pendingConfirmation = null;
      mutations.addedRecord = newRec;
      mutations.draftsChanged = true;

      const todayTotal = round2(currentSummary.hoy.ventas + newRec.ventas);
      const formatted = formatIngresoDirectoReply(newRec, todayTotal);
      replyText = formatted.text;
      buttons = formatted.buttons;

      step3Trace = {
        paso: 3,
        nombre: `Registro directo de ingreso (${metodoPago})`,
        estado: 'completado',
        detalle: `Añadido "${newRec.producto}" por S/ ${newRec.ventas.toFixed(2)} (${metodoPago}).`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Guardado en lista de ingresos (kallpa-db.json)',
        estado: 'completado',
        detalle: `Registro ${newRec.id} persistido en la lista de ingresos.`,
      };
    }
  } else if (
    extracted.intencion === 'registro' ||
    (req.inputType === 'image' && step2Result.visionDraft)
  ) {
    const vd = step2Result.visionDraft;
    const metodoPago =
      extracted.metodo_pago === 'transferencia' ? 'transferencia' : 'efectivo';
    const calc = validateAndComputeBusinessRecord({
      producto:
        vd?.producto ||
        extracted.producto ||
        db.pendingConfirmation?.producto ||
        'Ventas del día',
      ventas: vd?.ventas_soles ?? extracted.ventas_soles,
      gastos: vd?.gastos_soles ?? extracted.gastos_soles,
      horasTrabajo: vd?.horas_trabajo ?? extracted.horas_trabajo,
      horasCuidado: vd?.horas_cuidado ?? extracted.horas_cuidado,
    });

    if (!calc.valid) {
      step3Trace = {
        paso: 3,
        nombre: 'Validación de entrada numérica',
        estado: 'pendiente_confirmacion',
        detalle: calc.reason ?? 'Datos incompletos para calcular ganancia por hora.',
      };
      step4Trace = {
        paso: 4,
        nombre: 'Guardado omitido',
        estado: 'omitido',
        detalle: 'Se solicitaron datos válidos para evitar división entre cero.',
      };
      replyText = `${calc.reason} Ejemplo: "Vendí 12 pasteles a 8 soles, gasté 40 en harina y trabajé 3 horas".`;
      buttons = [
        { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
        {
          id: 'b-sem',
          label: '¿Cómo voy en la semana?',
          payload: '¿Estoy ganando en la semana?',
        },
      ];
    } else {
      const newRec: BusinessRecord = {
        id: `rec-${Date.now()}`,
        fechaISO: todayISO,
        hora: nowHHMM,
        fuente: step2Result.source,
        metodoPago,
        producto: calc.producto,
        ventas: calc.ventas,
        gastos: calc.gastos,
        gananciaNeta: calc.gananciaNeta,
        horasTrabajo: calc.horasTrabajo,
        horasCuidado: calc.horasCuidado,
        gananciaPorHora: calc.gananciaPorHora,
        semaforo: calc.semaforo,
        textoOriginal: normalizedText,
      };
      db.records.unshift(newRec);
      db.pendingConfirmation = null;
      mutations.addedRecord = newRec;
      mutations.draftsChanged = true;

      const respiroMsg = buildRespiroSuggestion(
        newRec.horasTrabajo,
        newRec.horasCuidado,
        extracted.estado_animo,
        round2(currentSummary.semana.gananciaNeta + newRec.gananciaNeta)
      );

      if (newRec.horasCuidado > 0 || extracted.estado_animo !== 'no_menciona') {
        const respiroEntry: RespiroCheckin = {
          id: `resp-${Date.now()}`,
          fechaISO: todayISO,
          animo:
            extracted.estado_animo === 'no_menciona'
              ? 'bien'
              : extracted.estado_animo,
          horasCuidado: newRec.horasCuidado,
          sugerencia: respiroMsg ?? 'Buen ritmo de trabajo y cuidado.',
        };
        db.respiroHistory.unshift(respiroEntry);
        mutations.addedRespiro = respiroEntry;
      }

      const formatted = formatRegistroReply(
        newRec,
        req.inputType === 'image' || req.inputType === 'audio',
        respiroMsg
      );
      replyText = formatted.text;
      buttons = formatted.buttons;
      semaforoBadge = {
        nivel: newRec.semaforo,
        etiqueta: getSemaforoMeta(newRec.semaforo).label,
        gananciaPorHora: newRec.gananciaPorHora,
      };

      step3Trace = {
        paso: 3,
        nombre: extraction.usedFallback
          ? 'Extracción de contingencia + Cálculo en código'
          : 'Extracción estructurada + Cálculo en código TypeScript',
        estado: 'completado',
        detalle: `Código calculó ganancia neta = S/ ${newRec.gananciaNeta.toFixed(2)} y por hora = S/ ${newRec.gananciaPorHora.toFixed(2)}/h.`,
      };
      step4Trace = {
        paso: 4,
        nombre: 'Guardado en JSON y actualización de caché',
        estado: 'completado',
        detalle: `Registro ${newRec.id} persistido en data/kallpa-db.json.`,
      };
    }
  } else if (extracted.intencion === 'semana_descanso') {
    const scheduled = scheduleRestBlockInWeek(
      db,
      normalizedText.toLowerCase().includes('mañana')
    );
    const changedDay = db.semana.find((d) => d.dia === scheduled.dia);
    if (changedDay) {
      mutations.changedSemanaDay = changedDay;
    }
    replyText =
      `Listo, bloqueé un descanso en tu semana (${scheduled.dia} tarde y noche). ` +
      `Con tu ganancia acumulada de S/ ${currentSummary.semana.gananciaNeta.toFixed(2)} esta semana, tu negocio sostiene ese respiro.`;
    buttons = [
      { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      {
        id: 'b-minka',
        label: 'Ver turnos Red Minka',
        payload: '¿Quién puede cuidar en Red Minka?',
      },
    ];
    step3Trace = {
      paso: 3,
      nombre: extraction.usedFastShortcut
        ? 'Atajo directo Mi Semana (sin llamada a IA)'
        : 'Actualización Mi Semana en código',
      estado: 'completado',
      detalle: `Bloque de descanso reservado en ${scheduled.dia}.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Guardado de calendario semanal',
      estado: 'completado',
      detalle: `Calendario actualizado en data/kallpa-db.json.`,
    };
  } else if (extracted.intencion === 'respiro') {
    const animo =
      extracted.estado_animo === 'no_menciona'
        ? 'cansada'
        : extracted.estado_animo;
    const suggestion =
      currentSummary.semana.gananciaNeta >= 80
        ? `Tu semana suma S/ ${currentSummary.semana.gananciaNeta.toFixed(2)} netos. Puedes darte medio día libre mañana sin perder tu meta.`
        : 'Haz una pausa de 20 minutos hoy y enfócate solo en tu producto con mayor margen por hora.';

    const respiroEntry: RespiroCheckin = {
      id: `resp-${Date.now()}`,
      fechaISO: todayISO,
      animo,
      horasCuidado: Math.max(0, extracted.horas_cuidado || 5),
      sugerencia: suggestion,
    };
    db.respiroHistory.unshift(respiroEntry);
    mutations.addedRespiro = respiroEntry;

    replyText =
      `Gracias por contármelo. Tu bienestar sostiene tu negocio.\n` +
      `🌿 ${suggestion}\n` +
      `Recuerda: esto es una guía de organización; si el agotamiento persiste, busca apoyo en tu centro de salud o red comunitaria.`;
    buttons = [
      {
        id: 'b-desc',
        label: 'Reservar descanso',
        payload: 'Mañana descanso en mi semana',
      },
      {
        id: 'b-minka',
        label: 'Pedir apoyo Red Minka',
        payload: '¿Quién puede cuidar en Red Minka?',
      },
    ];
    step3Trace = {
      paso: 3,
      nombre: 'Chequeo Respiro + Validación financiera en código',
      estado: 'completado',
      detalle: `Estado "${animo}" evaluado frente al margen semanal.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Guardado de chequeo Respiro',
      estado: 'completado',
      detalle: 'Chequeo guardado en data/kallpa-db.json.',
    };
  } else if (extracted.intencion === 'minka') {
    const disponibles = db.minkaShifts.filter(
      (s) => s.tipo === 'ofrece' && s.estado === 'disponible'
    );
    replyText =
      disponibles.length > 0
        ? `Tienes ${disponibles.length} turnos de cuidado disponibles en tu Red Minka:\n` +
          disponibles
            .slice(0, 2)
            .map((s) => `• ${s.vecina}: ${s.dia} ${s.horario} (${s.horas}h)`)
            .join('\n') +
          `\nPuedes reservar uno directo desde la pestaña Red Minka del panel.`
        : 'Por ahora no hay turnos abiertos en tu zona. Puedes agregar turnos propios o de tus vecinas en la pestaña Red Minka.';
    buttons = [
      { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      {
        id: 'b-sem',
        label: '¿Cómo voy en la semana?',
        payload: '¿Estoy ganando en la semana?',
      },
    ];
    step3Trace = {
      paso: 3,
      nombre: extraction.usedFastShortcut
        ? 'Atajo directo Red Minka (sin llamada a IA)'
        : 'Consulta Red Minka en código',
      estado: 'completado',
      detalle: `Se encontraron ${disponibles.length} turnos disponibles.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Lectura de banco de horas',
      estado: 'completado',
      detalle: 'Sin cambios en registros.',
    };
  } else if (extracted.intencion === 'ruta_formal') {
    const ruta = evaluateFormalRoute(currentSummary.semana.ventas);
    replyText =
      `Según tus ventas proyectadas (S/ ${ruta.mensualProyectado.toFixed(2)}/mes), podrías empezar en:\n` +
      `📋 ${ruta.regimen}.\n` +
      `Pasos: 1) Descarga App Personas SUNAT, 2) Saca tu RUC 10 con tu DNI, 3) Emite boletas simples. (Guía referencial SUNAT).`;
    buttons = [
      { id: 'b-hoy', label: '¿Cuánto gané hoy?', payload: '¿Cuánto gané hoy?' },
      {
        id: 'b-hora',
        label: '¿Cuánto vale mi hora?',
        payload: '¿Cuánto vale mi hora?',
      },
    ];
    step3Trace = {
      paso: 3,
      nombre: 'Evaluación Ruta Formal en código',
      estado: 'completado',
      detalle: `Proyección mensual S/ ${ruta.mensualProyectado.toFixed(2)}.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Consulta sin cambios',
      estado: 'completado',
      detalle: 'Orientación referencial generada.',
    };
  } else {
    const formatted = formatConsultaReply(
      extracted.tipo_consulta,
      currentSummary
    );
    replyText = formatted.text;
    buttons = formatted.buttons;
    semaforoBadge = formatted.semaforoBadge;

    step3Trace = {
      paso: 3,
      nombre: extraction.usedFastShortcut
        ? `Atajo directo de consulta (${extracted.tipo_consulta}) · 0 llamadas IA`
        : `Consulta determinística en código (${extracted.tipo_consulta})`,
      estado: 'completado',
      detalle: `Consultado resumen agregado y filtrado por fechas en server/db.ts.`,
    };
    step4Trace = {
      paso: 4,
      nombre: 'Lectura desde caché / JSON',
      estado: 'completado',
      detalle: 'Totales sincronizados con el panel web.',
    };
  }

  // Update suggested formal route dynamically when records change
  if (db.records.length > 0) {
    const updatedSummary = isStateless
      ? computeSummary(db)
      : getCachedSummary(db);
    const newRegimen = evaluateFormalRoute(updatedSummary.semana.ventas).regimen;
    if (db.emprendedora.regimenSugerido !== newRegimen) {
      db.emprendedora.regimenSugerido = newRegimen;
      mutations.profileUpdated = true;
    }
  }

  // PASO 5: Respuesta al chat
  const step5Trace: PipelineStepTrace = {
    paso: 5,
    nombre:
      req.channel === 'whatsapp_webhook'
        ? 'Respuesta formateada → Webhook WhatsApp'
        : 'Respuesta formateada → Chat App Kallpa',
    estado: 'completado',
    detalle: `Mensaje corto enviado con ${buttons.length} botones rápidos.`,
  };

  const pipelineTrace = [
    step1Trace,
    step2Result.trace,
    step3Trace,
    step4Trace,
    step5Trace,
  ];

  const replyMessage: ChatMessage = {
    id: `msg-k-${Date.now()}`,
    sender: 'kallpa',
    timestamp: nowHHMM,
    inputType: 'text',
    text: replyText,
    buttons: buttons.slice(0, 3),
    semaforoBadge,
    pipelineTrace,
  };

  db.messages.push(userMessage, replyMessage);
  db.lastPipelineTrace = pipelineTrace;
  if (!isStateless) {
    writeDatabase(db);
  }

  const summary = isStateless ? computeSummary(db) : getCachedSummary(db);

  return {
    replyMessage,
    userMessage,
    summary,
    db,
    pipelineTrace,
    mutations,
  };
}
