import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentConfig,
  type GenerateContentResponse,
} from '@google/genai';
import type { PendingQuoteDraft } from '../src/types/kallpa.ts';

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function createAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'El servicio de interpretación de voz e imagen no está configurado en Secrets todavía.'
    );
  }
  if (cachedAiClient && cachedApiKey === apiKey) {
    return cachedAiClient;
  }
  cachedApiKey = apiKey;
  cachedAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      // Let executeWithModelFallback control retries & model fallback quickly
      // instead of waiting up to 31s inside SDK default 5-attempt backoff.
      retryOptions: {
        attempts: 1,
      },
    },
  });
  return cachedAiClient;
}

interface ParsedAiErrorInfo {
  code: number | null;
  status: string;
  message: string;
}

export function extractAiErrorInfo(err: unknown): ParsedAiErrorInfo {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : String(err ?? '');

  let code: number | null =
    typeof (err as { status?: unknown })?.status === 'number'
      ? ((err as { status: number }).status ?? null)
      : typeof (err as { code?: unknown })?.code === 'number'
        ? ((err as { code: number }).code ?? null)
        : null;
  let status =
    typeof (err as { statusText?: unknown })?.statusText === 'string'
      ? (err as { statusText: string }).statusText
      : '';
  let message = rawMessage;

  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: unknown; status?: unknown; message?: unknown };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') {
          code = parsed.error.code;
        }
        if (typeof parsed.error.status === 'string') {
          status = parsed.error.status;
        }
        if (typeof parsed.error.message === 'string') {
          message = parsed.error.message;
        }
      }
    } catch {
      // keep rawMessage if JSON parse fails
    }
  }

  return { code, status, message };
}

export function isNonRetryableAuthOrConfigError(err: unknown): boolean {
  const info = extractAiErrorInfo(err);
  const combined = `${info.status} ${info.message}`.toUpperCase();

  if (
    combined.includes('NO ESTÁ CONFIGURADO EN SECRETS') ||
    combined.includes('API_KEY_INVALID') ||
    combined.includes('API KEY NOT VALID') ||
    combined.includes('PERMISSION_DENIED') ||
    combined.includes('NOT_FOUND') ||
    combined.includes('INVALID_ARGUMENT')
  ) {
    return true;
  }

  return (
    info.code === 400 ||
    info.code === 401 ||
    info.code === 403 ||
    info.code === 404
  );
}

export function isTransientAiError(err: unknown): boolean {
  if (isNonRetryableAuthOrConfigError(err)) {
    return false;
  }

  const info = extractAiErrorInfo(err);
  const combined = `${info.status} ${info.message}`.toUpperCase();

  if (
    info.code === 503 ||
    info.code === 502 ||
    info.code === 504 ||
    info.code === 500 ||
    info.code === 429
  ) {
    return true;
  }

  return (
    combined.includes('UNAVAILABLE') ||
    combined.includes('HIGH DEMAND') ||
    combined.includes('OVERLOADED') ||
    combined.includes('RESOURCE_EXHAUSTED') ||
    combined.includes('TRY AGAIN LATER') ||
    combined.includes('TEMPORAR') ||
    combined.includes('TIMEOUT') ||
    combined.includes('ABORT') ||
    combined.includes('FETCH FAILED') ||
    combined.includes('ECONNRESET') ||
    combined.includes('ETIMEDOUT') ||
    combined.includes('EMPTY_AI_RESPONSE')
  );
}

export function toFriendlySpanishAiError(
  err: unknown,
  context: 'chat' | 'audio' | 'image' = 'chat'
): { status: number; message: string; isTransient: boolean } {
  const info = extractAiErrorInfo(err);
  const combined = `${info.status} ${info.message}`.toUpperCase();

  if (combined.includes('NO ESTÁ CONFIGURADO EN SECRETS')) {
    return { status: 400, message: info.message, isTransient: false };
  }

  if (
    info.code === 401 ||
    info.code === 403 ||
    combined.includes('API_KEY_INVALID') ||
    combined.includes('API KEY NOT VALID') ||
    combined.includes('PERMISSION_DENIED')
  ) {
    return {
      status: 403,
      message:
        'La clave del servicio de interpretación no es válida o no tiene permisos. Revísala en Settings > Secrets.',
      isTransient: false,
    };
  }

  if (info.code === 404 || combined.includes('NOT_FOUND')) {
    return {
      status: 500,
      message:
        'El modelo de interpretación solicitado no está disponible en este momento.',
      isTransient: false,
    };
  }

  if (info.code === 429 || combined.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        'Se alcanzó el límite temporal de consultas. Espera unos segundos e intenta de nuevo.',
      isTransient: true,
    };
  }

  if (isTransientAiError(err)) {
    const message =
      context === 'audio'
        ? 'El servicio de voz tiene mucha demanda en este momento. Espera unos segundos e intenta grabar de nuevo o escribe tu mensaje.'
        : context === 'image'
          ? 'El servicio de lectura de fotos tiene mucha demanda en este momento. Espera unos segundos e intenta de nuevo o escribe los datos.'
          : 'El asistente está recibiendo muchas consultas en este momento. Vuelve a intentar en unos segundos o usa los botones rápidos.';
    return { status: 503, message, isTransient: true };
  }

  if (
    info.message.trim().startsWith('{') ||
    info.message.toLowerCase().includes('gemini')
  ) {
    return {
      status: 500,
      message:
        context === 'audio'
          ? 'No se pudo transcribir el audio en este momento. Intenta de nuevo o escribe tu mensaje.'
          : 'Ocurrió un inconveniente temporal al procesar tu mensaje. Intenta de nuevo en unos segundos.',
      isTransient: false,
    };
  }

  return {
    status: 400,
    message: info.message || 'Ocurrió un error al procesar tu solicitud.',
    isTransient: false,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withAbortTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`UPSTREAM_TIMEOUT: ${label} exceeded ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface ModelAttemptCandidate {
  model: string;
  maxAttempts: number;
  buildConfig?: () => GenerateContentConfig | undefined;
}

function dedupeCandidates(
  candidates: ModelAttemptCandidate[]
): ModelAttemptCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((c) => {
    const m = c.model.trim();
    if (!m || seen.has(m)) return false;
    seen.add(m);
    return true;
  });
}

async function executeWithModelFallback<T>(
  operationName: string,
  candidates: ModelAttemptCandidate[],
  runCall: (
    ai: GoogleGenAI,
    model: string,
    config: GenerateContentConfig | undefined
  ) => Promise<T>,
  timeoutMs = 15_000
): Promise<T> {
  const ai = createAiClient();
  const uniqueCandidates = dedupeCandidates(candidates);
  let lastError: unknown;

  for (let cIdx = 0; cIdx < uniqueCandidates.length; cIdx++) {
    const candidate = uniqueCandidates[cIdx];
    const baseConfig = candidate.buildConfig?.();

    for (let attempt = 1; attempt <= candidate.maxAttempts; attempt++) {
      try {
        return await withAbortTimeout(
          (abortSignal) =>
            runCall(ai, candidate.model, {
              ...baseConfig,
              abortSignal,
            }),
          timeoutMs,
          `${operationName}:${candidate.model}`
        );
      } catch (err) {
        lastError = err;

        if (isNonRetryableAuthOrConfigError(err)) {
          throw err;
        }

        const isLastAttemptForModel = attempt >= candidate.maxAttempts;
        const hasFallbackModel = cIdx < uniqueCandidates.length - 1;
        const transient = isTransientAiError(err);

        const errInfo = extractAiErrorInfo(err);
        const isTimeout = errInfo.message.includes('UPSTREAM_TIMEOUT');
        console.warn(
          `[aiClient] ${operationName} failed on ${candidate.model} (attempt ${attempt}/${candidate.maxAttempts}): code=${errInfo.code ?? 'unknown'} status=${errInfo.status || 'unknown'} msg=${errInfo.message.slice(0, 140)}`
        );

        if (!transient) {
          throw err;
        }

        // If the model stalled past timeout, immediately switch to the fallback model
        // instead of burning another full timeout window on the same model.
        if (isTimeout) {
          break;
        }

        if (!isLastAttemptForModel) {
          const baseDelay = 300 * Math.pow(2, attempt - 1);
          const jitter = Math.floor(Math.random() * 160);
          await sleep(baseDelay + jitter);
        } else if (hasFallbackModel) {
          await sleep(120 + Math.floor(Math.random() * 100));
        }
      }
    }
  }

  throw lastError;
}

function parseJsonFromAiResponse<T>(rawText: string | undefined): T {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    throw new Error('EMPTY_AI_RESPONSE: La respuesta del modelo llegó vacía.');
  }
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(withoutFences) as T;
}

export async function transcribeAudioWithAi(
  base64Audio: string,
  mimeType: string
): Promise<string> {
  const primaryTranscribeModel =
    process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe';
  const primaryMultimodalModel =
    process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

  const parts = [
    {
      inlineData: {
        mimeType,
        data: base64Audio,
      },
    },
    {
      text:
        'Transcribe exactamente en español peruano lo que dice esta emprendedora sobre su nombre, nombre de su negocio, distrito o ciudad, ' +
        'pagos recibidos en efectivo o transferencia (ej. "pago de arreglo floral", "yape", "plin"), ventas, gastos, recetas, materiales con cantidades (kg, g, L, ml, tallas), costo de cada material, horas trabajadas o cuidado familiar. Devuelve solo el texto transcrito.',
    },
  ];

  const response = await executeWithModelFallback<GenerateContentResponse>(
    'transcribeAudio',
    [
      { model: primaryTranscribeModel, maxAttempts: 2 },
      { model: primaryMultimodalModel, maxAttempts: 1 },
      { model: 'gemini-3.1-flash-lite', maxAttempts: 1 },
    ],
    (ai, model, config) =>
      ai.models.generateContent({
        model,
        contents: { parts },
        config,
      }),
    20_000
  );

  return (response.text ?? '').trim();
}

export interface DetectedMaterialOcr {
  nombre: string;
  cantidad: string;
  unidad: string;
  costo_soles: number;
  tiene_costo: boolean;
}

export interface NotebookOcrData {
  texto_leido: string;
  numeros_poco_claros: boolean;
  nota_claridad: string;
  es_receta_o_cotizacion: boolean;
  producto: string;
  ventas_soles: number;
  gastos_soles: number;
  horas_trabajo: number;
  horas_cuidado: number;
  costo_hora_trabajo: number;
  cantidad_producida: number;
  tipo_emprendimiento: 'comida' | 'ropa' | 'calzado' | 'otros';
  unidad_trabajo: string;
  materiales_detectados: DetectedMaterialOcr[];
}

export async function readNotebookImageWithAi(
  base64Image: string,
  mimeType: string
): Promise<NotebookOcrData> {
  const primaryModel = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const parts = [
    {
      inlineData: {
        mimeType,
        data: base64Image,
      },
    },
    {
      text:
        'Lee cuidadosamente esta foto de cuadernillo de apuntes, receta, lista de materiales o pedido de una emprendedora peruana (moneda Soles S/). ' +
        'Si la foto contiene una receta, ficha de confección o lista de materiales/ingredientes para cotizar precio, marca es_receta_o_cotizacion = true y lista cada material en materiales_detectados (con nombre, cantidad, unidad como kg/g/L/ml/m/par/unid, costo_soles y tiene_costo = true SOLO si el costo aparece escrito; si no tiene precio escrito pon costo_soles = 0 y tiene_costo = false). ' +
        'Si es un registro de ventas/gastos del día, marca es_receta_o_cotizacion = false y reporta ventas_soles, gastos_soles, horas_trabajo y horas_cuidado. ' +
        'Nunca inventes precios ni realices cálculos de margen: reporta solo los datos literales visibles. ' +
        'Si algún número está borroso, tachado, cortado o ambiguo, marca numeros_poco_claros = true y explica brevemente en nota_claridad.',
    },
  ];

  const baseSchemaConfig: Omit<GenerateContentConfig, 'thinkingConfig'> = {
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        texto_leido: { type: Type.STRING },
        numeros_poco_claros: { type: Type.BOOLEAN },
        nota_claridad: { type: Type.STRING },
        es_receta_o_cotizacion: { type: Type.BOOLEAN },
        producto: { type: Type.STRING },
        ventas_soles: { type: Type.NUMBER },
        gastos_soles: { type: Type.NUMBER },
        horas_trabajo: { type: Type.NUMBER },
        horas_cuidado: { type: Type.NUMBER },
        costo_hora_trabajo: { type: Type.NUMBER },
        cantidad_producida: { type: Type.NUMBER },
        tipo_emprendimiento: {
          type: Type.STRING,
          enum: ['comida', 'ropa', 'calzado', 'otros'],
        },
        unidad_trabajo: { type: Type.STRING },
        materiales_detectados: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nombre: { type: Type.STRING },
              cantidad: { type: Type.STRING },
              unidad: { type: Type.STRING },
              costo_soles: { type: Type.NUMBER },
              tiene_costo: { type: Type.BOOLEAN },
            },
            required: [
              'nombre',
              'cantidad',
              'unidad',
              'costo_soles',
              'tiene_costo',
            ],
          },
        },
      },
      required: [
        'texto_leido',
        'numeros_poco_claros',
        'nota_claridad',
        'es_receta_o_cotizacion',
        'producto',
        'ventas_soles',
        'gastos_soles',
        'horas_trabajo',
        'horas_cuidado',
        'costo_hora_trabajo',
        'cantidad_producida',
        'tipo_emprendimiento',
        'unidad_trabajo',
        'materiales_detectados',
      ],
    },
  };

  return executeWithModelFallback<NotebookOcrData>(
    'readNotebookImage',
    [
      {
        model: primaryModel,
        maxAttempts: 2,
        buildConfig: () =>
          primaryModel === 'gemini-3.1-flash-lite'
            ? { ...baseSchemaConfig }
            : {
                ...baseSchemaConfig,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
      },
      {
        model: 'gemini-3.1-flash-lite',
        maxAttempts: 2,
        buildConfig: () => ({ ...baseSchemaConfig }),
      },
    ],
    async (ai, model, config) => {
      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config,
      });
      return parseJsonFromAiResponse<NotebookOcrData>(response.text);
    },
    22_000
  );
}

export interface AiExtractedIntent {
  intencion:
    | 'onboarding_perfil'
    | 'registro_ingreso'
    | 'registro'
    | 'consulta'
    | 'cotizar_precio'
    | 'completar_cotizacion'
    | 'confirmar_pendiente'
    | 'corregir_pendiente'
    | 'cancelar_pendiente'
    | 'respiro'
    | 'semana_descanso'
    | 'minka'
    | 'ruta_formal';
  nombre_usuaria: string;
  nombre_negocio: string;
  ciudad_negocio: string;
  producto: string;
  ventas_soles: number;
  gastos_soles: number;
  horas_trabajo: number;
  horas_cuidado: number;
  costo_hora_trabajo: number;
  cantidad_producida: number;
  margen_pct: number;
  tipo_emprendimiento: 'comida' | 'ropa' | 'calzado' | 'otros';
  unidad_trabajo: string;
  metodo_pago: 'efectivo' | 'transferencia' | 'no_menciona';
  materiales_detectados: DetectedMaterialOcr[];
  estado_animo: 'bien' | 'cansada' | 'agotada' | 'no_menciona';
  tipo_consulta:
    | 'ganancia_hoy'
    | 'ganancia_semana'
    | 'valor_hora'
    | 'mejor_producto'
    | 'resumen_cuidado'
    | 'ruta_formal'
    | 'general';
  periodo: 'hoy' | 'semana' | 'todo';
  dia_descanso: string;
}

export interface ExtractionContext {
  hasPendingConfirmation: boolean;
  pendingQuoteDraft: PendingQuoteDraft | null;
  onboardingCompleted: boolean;
}

export async function extractStructuredIntentWithAi(
  normalizedText: string,
  ctx: ExtractionContext
): Promise<AiExtractedIntent> {
  const primaryModel = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';

  const pendingMaterialsDesc = ctx.pendingQuoteDraft
    ? ctx.pendingQuoteDraft.materiales
        .map(
          (m) =>
            `${m.nombre} (${m.cantidad} ${m.unidad}, ${
              m.tieneCosto ? `S/ ${m.costo}` : 'SIN COSTO AÚN'
            })`
        )
        .join('; ')
    : '';

  const contextBlock = [
    `¿Perfil inicial (nombre, negocio, lugar) ya completado?: ${ctx.onboardingCompleted ? 'SÍ' : 'NO'}`,
    `¿Hay borrador de cuadernillo pendiente de confirmación?: ${ctx.hasPendingConfirmation ? 'SÍ' : 'NO'}`,
    ctx.pendingQuoteDraft
      ? `¿Hay una receta/cotización esperando costos faltantes?: SÍ -> Producto: "${ctx.pendingQuoteDraft.nombreProducto}". Materiales: [${pendingMaterialsDesc}]. Horas actuales: ${ctx.pendingQuoteDraft.horasTrabajo}. Costo hora actual: ${ctx.pendingQuoteDraft.costoHoraTrabajo}.`
      : '¿Hay una receta/cotización esperando costos faltantes?: NO',
  ].join('\n');

  const baseIntentConfig: Omit<GenerateContentConfig, 'thinkingConfig'> = {
    systemInstruction:
      'Eres el extractor de datos estructurados de Kallpa para emprendedoras peruanas. ' +
      'Tu única tarea es clasificar la intención y extraer textos/números literales. NUNCA inventes nombres, negocios, ciudades ni precios, y NUNCA hagas cálculos matemáticos. ' +
      'Reglas clave:\n' +
      '1) Si el perfil inicial NO está completado y la emprendedora dice su nombre, cómo se llama su negocio o dónde queda (ej. "Me llamo María, mi negocio es Pasteles María y soy de Comas"), usa intencion = "onboarding_perfil" y extrae nombre_usuaria, nombre_negocio y ciudad_negocio tal como los dijo (deja "" si alguno no lo mencionó). También si los menciona junto a otro mensaje, llénalos.\n' +
      '2) Si hay una receta/cotización esperando costos faltantes y la usuaria responde con precios de materiales, horas de trabajo o valor de su hora, usa intencion = "completar_cotizacion" y coloca en materiales_detectados cada material con su costo_soles y tiene_costo = true (si solo envió números en orden, asígnalos en el mismo orden de los materiales SIN COSTO AÚN).\n' +
      '3) Si la usuaria pega o dicta una receta, lista de ingredientes/materiales o pregunta cuánto cobrar (incluyendo comida por kg/g o ropa/calzado por tallas), usa intencion = "cotizar_precio". Extrae cada ingrediente/material en materiales_detectados. MUY IMPORTANTE: si NO menciona el precio/costo de un material, pon costo_soles = 0 y tiene_costo = false; si SÍ menciona su costo, pon el monto y tiene_costo = true. Si no menciona horas_trabajo o costo_hora_trabajo, déjalos en 0 (no los inventes).\n' +
      '4) Si la usuaria registra un pago o cobro directo (especialmente en voz o en efectivo, ej. "pago de arreglo floral 85 soles en efectivo", "me pagaron 50 soles por un pedido", "cobré 120 soles en efectivo", "ingreso de 60 soles"), usa intencion = "registro_ingreso", pon el nombre del pedido en producto (ej. "Arreglo floral"), el monto en ventas_soles, gastos_soles = 0 si no menciona, horas_trabajo = 0 si no menciona, y metodo_pago = "efectivo" (o "transferencia" si menciona yape, plin, transferencia o banco).',
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        intencion: {
          type: Type.STRING,
          enum: [
            'onboarding_perfil',
            'registro_ingreso',
            'registro',
            'consulta',
            'cotizar_precio',
            'completar_cotizacion',
            'confirmar_pendiente',
            'corregir_pendiente',
            'cancelar_pendiente',
            'respiro',
            'semana_descanso',
            'minka',
            'ruta_formal',
          ],
        },
        nombre_usuaria: { type: Type.STRING },
        nombre_negocio: { type: Type.STRING },
        ciudad_negocio: { type: Type.STRING },
        producto: { type: Type.STRING },
        ventas_soles: { type: Type.NUMBER },
        gastos_soles: { type: Type.NUMBER },
        horas_trabajo: { type: Type.NUMBER },
        horas_cuidado: { type: Type.NUMBER },
        costo_hora_trabajo: { type: Type.NUMBER },
        cantidad_producida: { type: Type.NUMBER },
        margen_pct: { type: Type.NUMBER },
        tipo_emprendimiento: {
          type: Type.STRING,
          enum: ['comida', 'ropa', 'calzado', 'otros'],
        },
        unidad_trabajo: { type: Type.STRING },
        metodo_pago: {
          type: Type.STRING,
          enum: ['efectivo', 'transferencia', 'no_menciona'],
        },
        materiales_detectados: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nombre: { type: Type.STRING },
              cantidad: { type: Type.STRING },
              unidad: { type: Type.STRING },
              costo_soles: { type: Type.NUMBER },
              tiene_costo: { type: Type.BOOLEAN },
            },
            required: [
              'nombre',
              'cantidad',
              'unidad',
              'costo_soles',
              'tiene_costo',
            ],
          },
        },
        estado_animo: {
          type: Type.STRING,
          enum: ['bien', 'cansada', 'agotada', 'no_menciona'],
        },
        tipo_consulta: {
          type: Type.STRING,
          enum: [
            'ganancia_hoy',
            'ganancia_semana',
            'valor_hora',
            'mejor_producto',
            'resumen_cuidado',
            'ruta_formal',
            'general',
          ],
        },
        periodo: {
          type: Type.STRING,
          enum: ['hoy', 'semana', 'todo'],
        },
        dia_descanso: { type: Type.STRING },
      },
      required: [
        'intencion',
        'nombre_usuaria',
        'nombre_negocio',
        'ciudad_negocio',
        'producto',
        'ventas_soles',
        'gastos_soles',
        'horas_trabajo',
        'horas_cuidado',
        'costo_hora_trabajo',
        'cantidad_producida',
        'margen_pct',
        'tipo_emprendimiento',
        'unidad_trabajo',
        'metodo_pago',
        'materiales_detectados',
        'estado_animo',
        'tipo_consulta',
        'periodo',
        'dia_descanso',
      ],
    },
  };

  const contents = `${contextBlock}\n\nMensaje de la emprendedora: "${normalizedText}"`;

  return executeWithModelFallback<AiExtractedIntent>(
    'extractStructuredIntent',
    [
      {
        model: primaryModel,
        maxAttempts: 2,
        buildConfig: () =>
          primaryModel === 'gemini-3.1-flash-lite'
            ? { ...baseIntentConfig }
            : {
                ...baseIntentConfig,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
      },
      {
        model: 'gemini-3.1-flash-lite',
        maxAttempts: 2,
        buildConfig: () => ({ ...baseIntentConfig }),
      },
    ],
    async (ai, model, config) => {
      const response = await ai.models.generateContent({
        model,
        contents,
        config,
      });
      return parseJsonFromAiResponse<AiExtractedIntent>(response.text);
    },
    15_000
  );
}
