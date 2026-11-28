import type { WhatsAppClientMessage } from '../src/types/kallpa.ts';
import { round2 } from './financeMath.ts';

export interface ParsedWhatsAppExportResult {
  totalMensajesLeidos: number;
  mensajesClientes: WhatsAppClientMessage[];
  transferenciasDetectadas: number;
}

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function toIsoDate(rawDate: string): string {
  const parts = rawDate.trim().split(/[/-]/);
  if (parts.length !== 3) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  const d = parts[0].padStart(2, '0');
  const m = parts[1].padStart(2, '0');
  let y = parts[2];
  if (y.length === 2) {
    y = `20${y}`;
  }
  return `${y}-${m}-${d}`;
}

function to24HourHHMM(rawTime: string): string {
  const clean = rawTime.trim().toLowerCase();
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/i);
  if (!match) return '12:00';
  let hour = Number(match[1]);
  const min = match[2];
  const meridiem = match[3] ? match[3].replace(/[\s.]/g, '') : '';
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${min}`;
}

function detectTransferMethod(text: string): string | undefined {
  const norm = normalizeText(text);
  if (norm.includes('yape')) return 'Yape';
  if (norm.includes('plin')) return 'Plin';
  if (norm.includes('bcp')) return 'BCP';
  if (norm.includes('bbva')) return 'BBVA';
  if (norm.includes('interbank')) return 'Interbank';
  if (norm.includes('scotiabank')) return 'Scotiabank';
  if (norm.includes('deposito') || norm.includes('deposite')) return 'Depósito';
  if (
    norm.includes('transfer') ||
    norm.includes('cci') ||
    norm.includes('comprobante') ||
    norm.includes('voucher') ||
    norm.includes('abono') ||
    norm.includes('abone')
  ) {
    return 'Transferencia';
  }
  return undefined;
}

function extractTransferAmount(text: string): number {
  // 1. Prioritize explicit currency formats like "S/ 85.50" or "85 soles"
  const currencyRegex =
    /(?:s\/\.?\s*(\d{1,5}(?:[.,]\d{1,2})?)|(\d{1,5}(?:[.,]\d{1,2})?)\s*soles?)\b/gi;
  const currencyMatches = Array.from(text.matchAll(currencyRegex));
  for (const m of currencyMatches) {
    const raw = (m[1] ?? m[2] ?? '').replace(',', '.');
    const val = Number(raw);
    if (Number.isFinite(val) && val > 0 && val <= 20000) {
      return round2(val);
    }
  }

  // 2. Fallback: number immediately following a transfer verb/keyword
  const norm = normalizeText(text);
  const keywordAmountRegex =
    /\b(?:yapee?|plin|plinee?|transferi|transferencia|deposite|deposito|pague|abone|cancele|envie|pase|por|de)\s+(?:de\s+)?(\d{1,5}(?:[.,]\d{1,2})?)\b/gi;
  const kwMatches = Array.from(norm.matchAll(keywordAmountRegex));
  for (const m of kwMatches) {
    const val = Number((m[1] ?? '').replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && val <= 20000) {
      return round2(val);
    }
  }

  return 0;
}

export function extractConceptFromTransferMessage(
  mensaje: string,
  usuario: string
): string {
  const clean = mensaje.replace(/\s+/g, ' ').trim();
  const conceptMatch = clean.match(
    /(?:por\s+(?:el|la|los|las|un|una)?\s*|de\s+(?:el|la|un|una)?\s*)([a-záéíóúñ\s]{3,45})(?:[.,!?\n]|$)/i
  );
  if (conceptMatch) {
    const candidate = conceptMatch[1]
      .replace(/\b(?:soles?|s\/|yape|plin|transferencia|bcp|bbva|interbank|hoy|ya)\b/gi, '')
      .trim();
    if (candidate.length >= 3) {
      return `${candidate.charAt(0).toUpperCase()}${candidate.slice(1)} (${usuario})`;
    }
  }
  return `Pago transferencia · ${usuario}`;
}

export function userHasClienteWord(usuario: string): boolean {
  return normalizeText(usuario).includes('cliente');
}

export function parseWhatsAppTxtExport(
  rawText: string
): ParsedWhatsAppExportResult {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');

  // Matches both:
  // Android: 27/11/2026, 10:15 - Cliente Ana: mensaje
  // Android 12h: 27/11/2026, 10:15 a. m. - Cliente Ana: mensaje
  // iOS: [27/11/2026, 10:15:32] Cliente Ana: mensaje
  const linePattern =
    /^(?:\[?(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s*m\.?)?)\]?\s*(?:-\s*)?)([^:\n]{1,80}):\s*(.*)$/i;

  const allParsed: Array<{
    fechaTexto: string;
    horaTexto: string;
    fechaISO: string;
    usuario: string;
    mensaje: string;
  }> = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\uFEFF/, '').trimEnd();
    if (!line.trim()) continue;

    const match = line.match(linePattern);
    if (match) {
      const fechaTexto = match[1].trim();
      const rawHora = match[2].trim();
      const usuario = match[3].trim();
      const mensaje = match[4].trim();

      // Skip WhatsApp encryption/system notices
      if (
        normalizeText(mensaje).includes(
          'los mensajes y las llamadas estan cifrados'
        )
      ) {
        continue;
      }

      allParsed.push({
        fechaTexto,
        horaTexto: to24HourHHMM(rawHora),
        fechaISO: toIsoDate(fechaTexto),
        usuario,
        mensaje,
      });
    } else if (allParsed.length > 0) {
      // Multi-line continuation of the previous WhatsApp message
      allParsed[allParsed.length - 1].mensaje += `\n${line.trim()}`;
    }
  }

  // Strictly keep ONLY messages whose username/sender carries the word "cliente"
  const clientMessages: WhatsAppClientMessage[] = [];
  let transferCount = 0;

  allParsed.forEach((entry, idx) => {
    if (!userHasClienteWord(entry.usuario)) return;

    const cleanMsg = entry.mensaje.trim();
    if (!cleanMsg || cleanMsg === '<Multimedia omitido>') return;

    const normMsg = normalizeText(cleanMsg);
    const hasTransferWord =
      /\b(yape|yapee|yapeado|plin|plinee|transferencia|transferi|transf|transfiero|deposito|deposite|bcp|bbva|interbank|scotiabank|banbif|cci|comprobante|voucher|abono|abone|pague|pagado|cancele|te\s+pase|pago\s+por|ya\s+te\s+envie)\b/i.test(
        normMsg
      );
    const amount = hasTransferWord ? extractTransferAmount(cleanMsg) : 0;
    const isTransfer = hasTransferWord && amount > 0;
    const method = isTransfer ? detectTransferMethod(cleanMsg) ?? 'Transferencia' : undefined;

    if (isTransfer) transferCount += 1;

    clientMessages.push({
      id: `wa-${Date.now()}-${idx}`,
      fechaTexto: entry.fechaTexto,
      horaTexto: entry.horaTexto,
      fechaISO: entry.fechaISO,
      usuario: entry.usuario,
      mensaje: cleanMsg,
      esTransferencia: isTransfer,
      montoDetectado: amount,
      medioTransferencia: method,
      agregadoAIngresos: false,
    });
  });

  return {
    totalMensajesLeidos: allParsed.length,
    mensajesClientes: clientMessages,
    transferenciasDetectadas: transferCount,
  };
}

export function formatWhatsAppClientTxt(
  messages: WhatsAppClientMessage[]
): string {
  const clientOnly = messages.filter((m) => userHasClienteWord(m.usuario));
  if (clientOnly.length === 0) {
    return '# No hay mensajes exportados de usuarios con la palabra "cliente".\n';
  }
  return clientOnly
    .map(
      (m) =>
        `${m.fechaTexto}, ${m.horaTexto} - ${m.usuario}: ${m.mensaje}${
          m.esTransferencia
            ? ` [${m.medioTransferencia || 'Transferencia'}: S/ ${m.montoDetectado.toFixed(2)}]`
            : ''
        }`
    )
    .join('\n');
}
