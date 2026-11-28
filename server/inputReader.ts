import type { InputSource, PipelineStepTrace } from '../src/types/kallpa.ts';
import {
  readNotebookImageWithAi,
  transcribeAudioWithAi,
  type NotebookOcrData,
} from './aiClient.ts';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp3',
  'audio/mpeg',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
  'audio/3gpp',
  'audio/x-matroska',
]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB decoded limit
const MAX_AUDIO_BYTES = 6 * 1024 * 1024; // 6 MB decoded limit

export interface NormalizedMediaInput {
  channel: 'web' | 'whatsapp_webhook';
  inputType: 'text' | 'button' | 'audio' | 'image';
  text?: string;
  buttonPayload?: string;
  audioBase64?: string;
  audioMimeType?: string;
  audioDurationSec?: number;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface ReadInputOutput {
  normalizedText: string;
  visionDraft: NotebookOcrData | null;
  source: InputSource;
  trace: PipelineStepTrace;
}

export function stripDataUrlPrefix(raw: string): string {
  const idx = raw.indexOf('base64,');
  return idx >= 0 ? raw.slice(idx + 7) : raw;
}

export function normalizeMime(
  mime: string | undefined,
  fallback: string
): string {
  if (!mime) return fallback;
  return mime.split(';')[0].trim().toLowerCase();
}

function estimateBase64Bytes(cleanBase64: string): number {
  return Math.floor((cleanBase64.length * 3) / 4);
}

export async function transcribeValidatedAudio(
  audioBase64: string,
  audioMimeType?: string
): Promise<{ transcript: string; cleanMime: string }> {
  const rawMime = normalizeMime(audioMimeType, 'audio/webm');
  if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
    throw new Error(`Formato de audio no soportado: ${rawMime}`);
  }
  const cleanMime =
    rawMime === 'audio/x-matroska'
      ? 'audio/webm'
      : rawMime === 'audio/wave' || rawMime === 'audio/x-wav'
        ? 'audio/wav'
        : rawMime;
  const cleanBase64 = stripDataUrlPrefix(audioBase64).trim();
  if (!cleanBase64 || estimateBase64Bytes(cleanBase64) < 64) {
    throw new Error(
      'El audio grabado quedó vacío. Acércate al micrófono e intenta nuevamente.'
    );
  }
  if (estimateBase64Bytes(cleanBase64) > MAX_AUDIO_BYTES) {
    throw new Error(
      'El audio supera el límite de 6 MB. Intenta una nota de voz más corta.'
    );
  }

  const transcript = await transcribeAudioWithAi(cleanBase64, cleanMime);
  if (!transcript) {
    throw new Error(
      'No se pudo entender el audio. Intenta hablar más cerca del micrófono o escribir el mensaje.'
    );
  }
  return { transcript, cleanMime };
}

export async function readAndNormalizeInput(
  req: NormalizedMediaInput
): Promise<ReadInputOutput> {
  if (req.inputType === 'audio') {
    if (!req.audioBase64) {
      throw new Error('No se recibió audio para transcribir.');
    }
    const { transcript, cleanMime } = await transcribeValidatedAudio(
      req.audioBase64,
      req.audioMimeType
    );

    return {
      normalizedText: transcript,
      visionDraft: null,
      source: req.channel === 'whatsapp_webhook' ? 'webhook' : 'voz',
      trace: {
        paso: 2,
        nombre: 'Transcripción de voz (IA)',
        estado: 'completado',
        detalle: `Audio transcrito a texto limpio (${cleanMime}).`,
        datos: { transcrito: transcript },
      },
    };
  }

  if (req.inputType === 'image') {
    if (!req.imageBase64) {
      throw new Error('No se recibió imagen de cuadernillo o producto.');
    }
    const cleanMime = normalizeMime(req.imageMimeType, 'image/jpeg');
    if (!ALLOWED_IMAGE_MIMES.has(cleanMime)) {
      throw new Error(`Formato de imagen no soportado: ${cleanMime}`);
    }
    const cleanBase64 = stripDataUrlPrefix(req.imageBase64);
    if (estimateBase64Bytes(cleanBase64) > MAX_IMAGE_BYTES) {
      throw new Error(
        'La foto supera el límite de 4 MB. Comprime o toma la foto con menor resolución.'
      );
    }

    const parsed = await readNotebookImageWithAi(cleanBase64, cleanMime);

    return {
      normalizedText:
        parsed.texto_leido ||
        req.text ||
        'Foto de cuadernillo enviada sin texto legible.',
      visionDraft: parsed,
      source: req.channel === 'whatsapp_webhook' ? 'webhook' : 'cuadernillo',
      trace: {
        paso: 2,
        nombre: 'Lectura Visión / OCR de cuadernillo',
        estado: parsed.numeros_poco_claros
          ? 'pendiente_confirmacion'
          : 'completado',
        detalle: parsed.numeros_poco_claros
          ? `Se detectaron números con poca claridad: ${parsed.nota_claridad}`
          : 'Apuntes del cuadernillo leídos y estructurados.',
        datos: {
          texto_leido: parsed.texto_leido,
          numeros_poco_claros: parsed.numeros_poco_claros,
          nota_claridad: parsed.nota_claridad,
        },
      },
    };
  }

  const rawText = (req.buttonPayload ?? req.text ?? '').trim();
  if (!rawText) {
    throw new Error('Escribe un mensaje, graba un audio o sube una foto.');
  }

  const source: InputSource =
    req.channel === 'whatsapp_webhook'
      ? 'webhook'
      : req.inputType === 'button'
        ? 'boton'
        : 'texto';

  return {
    normalizedText: rawText,
    visionDraft: null,
    source,
    trace: {
      paso: 2,
      nombre: 'Lectura directa de texto / botón',
      estado: 'completado',
      detalle: 'Entrada resuelta sin requerir transcripción ni OCR.',
      datos: { texto: rawText },
    },
  };
}
