import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Calculator,
  CalendarDays,
  Camera,
  Check,
  ChevronRight,
  FileAudio,
  FileSpreadsheet,
  LayoutGrid,
  Loader2,
  Menu,
  Mic,
  RotateCcw,
  Send,
  Square,
  User,
  Users,
} from 'lucide-react';
import type { ActiveTab, ChatMessage, QuickButton } from '../types/kallpa';
import { authFetch } from '../services/apiClient';

interface WhatsAppSimulatorProps {
  messages: ChatMessage[];
  loading: boolean;
  error: string | null;
  activeTab: ActiveTab;
  userName?: string;
  showDeviceFrame?: boolean;
  fullScreen?: boolean;
  onSelectOption: (tab: ActiveTab) => void;
  onOpenTaskbar?: () => void;
  onResetChat?: () => void;
  onSendText: (text: string) => Promise<void>;
  onSendButton: (button: QuickButton) => Promise<void>;
  onSendAudio: (
    audioBase64: string,
    mimeType: string,
    durationSec: number
  ) => Promise<void>;
  onSendImage: (
    imageBase64: string,
    mimeType: string,
    caption?: string
  ) => Promise<void>;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

const MAX_AUDIO_CLIENT_BYTES = 6 * 1024 * 1024;

const FIVE_OPTIONS: Array<{
  id: ActiveTab;
  label: string;
  subtitle: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'semaforo',
    label: '1. Mi Semáforo',
    subtitle: 'Ganancia real por hora y chequeo Respiro',
    Icon: BarChart3,
  },
  {
    id: 'historial',
    label: '2. Ingresos',
    subtitle: 'Pagos en efectivo, digitales y clientes (.cliente)',
    Icon: FileSpreadsheet,
  },
  {
    id: 'precios',
    label: '3. Precios y Recetas',
    subtitle: 'Recetas fijas, ingredientes y costos por rubro',
    Icon: Calculator,
  },
  {
    id: 'semana',
    label: '4. Mi Semana',
    subtitle: 'Resumen de tu semana, negocio y descanso',
    Icon: CalendarDays,
  },
  {
    id: 'minka',
    label: '5. Red Minka',
    subtitle: 'Turnos de cuidado compartido con vecinas',
    Icon: Users,
  },
];

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function encodeWavFromFloat32(
  chunks: Float32Array[],
  sampleRate: number
): Blob {
  const totalLength = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const buffer = new ArrayBuffer(44 + totalLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalLength * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el audio.'));
    reader.readAsDataURL(blob);
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageFile(
  file: File
): Promise<{ dataUrl: string; mimeType: string }> {
  const rawUrl = await readFileAsDataUrl(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/jpeg' });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve({
        dataUrl: canvas.toDataURL('image/jpeg', 0.82),
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () =>
      resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/jpeg' });
    img.src = rawUrl;
  });
}

export const WhatsAppSimulator: React.FC<WhatsAppSimulatorProps> = ({
  messages,
  loading,
  error,
  activeTab,
  userName,
  showDeviceFrame = false,
  fullScreen = true,
  onSelectOption,
  onOpenTaskbar,
  onResetChat,
  onSendText,
  onSendButton,
  onSendAudio,
  onSendImage,
}) => {
  const [inputText, setInputText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [transcribedHint, setTranscribedHint] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showOptionsCard] = useState(true);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const optionsMenuRef = useRef<HTMLDivElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const isRecordingRef = useRef(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const pcmSampleRateRef = useRef<number>(16000);
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const secondsRef = useRef<number>(0);

  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const baseTextRef = useRef<string>('');
  const finalTranscriptRef = useRef<string>('');
  const latestFullTranscriptRef = useRef<string>('');

  useEffect(() => {
    if (messages.length > 1) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, loading]);

  const cleanupAudioResources = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore disconnect errors
      }
      processorRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        void audioContextRef.current.close();
      } catch {
        // ignore close errors
      }
      audioContextRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setMicLevel(0);
  };

  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      cleanupAudioResources();
    };
  }, []);

  const handleSubmitText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || loading || isTranscribing) return;
    setLocalError(null);
    setTranscribedHint(false);
    setInputText('');
    await onSendText(trimmed);
  };

  const transcribeAudioBlobOnServer = async (blob: Blob, mimeType: string) => {
    setIsTranscribing(true);
    try {
      const dataUrl = await blobToDataUrl(blob);
      const res = await authFetch('/api/transcribe', {
        method: 'POST',
        body: JSON.stringify({
          audioBase64: dataUrl,
          audioMimeType: mimeType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data.error || 'No se pudieron transcribir las palabras del audio.'
        );
      }
      const transcript = String(data.transcript || '').trim();
      if (!transcript) {
        throw new Error(
          'No se escucharon palabras claras. Acércate al micrófono e intenta nuevamente.'
        );
      }
      const prefix = baseTextRef.current ? `${baseTextRef.current} ` : '';
      setInputText(`${prefix}${transcript}`);
      setTranscribedHint(true);
      window.setTimeout(() => textInputRef.current?.focus(), 40);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'No se pudo transcribir el audio.'
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  const startRecording = async () => {
    if (loading || isRecording || isTranscribing) return;
    setLocalError(null);
    setTranscribedHint(false);

    baseTextRef.current = inputText.trim();
    finalTranscriptRef.current = '';
    latestFullTranscriptRef.current = '';
    setLiveTranscript('');
    audioChunksRef.current = [];
    pcmChunksRef.current = [];
    secondsRef.current = 0;
    setRecordingSeconds(0);

    let speechStarted = false;
    let streamStarted = false;
    let micDeniedMessage = '';

    // 1. Start Web Speech Recognition for real-time word-by-word transcription
    const SpeechCtor = getSpeechRecognitionCtor();
    if (SpeechCtor) {
      try {
        const recognition = new SpeechCtor();
        recognition.lang = 'es-PE';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onresult = (ev) => {
          let finalPart = finalTranscriptRef.current;
          let interimPart = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const textChunk = ev.results[i][0]?.transcript ?? '';
            if (ev.results[i].isFinal) {
              finalPart = `${finalPart} ${textChunk}`.trim();
            } else {
              interimPart = `${interimPart} ${textChunk}`.trim();
            }
          }
          finalTranscriptRef.current = finalPart;
          const combinedTranscript = `${finalPart} ${interimPart}`.trim();
          latestFullTranscriptRef.current = combinedTranscript;
          setLiveTranscript(combinedTranscript);
          if (combinedTranscript) {
            const prefix = baseTextRef.current ? `${baseTextRef.current} ` : '';
            setInputText(`${prefix}${combinedTranscript}`);
          }
        };

        recognition.onerror = (ev) => {
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            micDeniedMessage =
              'El navegador bloqueó el permiso del micrófono. Actívalo en el icono de candado de la barra de direcciones.';
          }
        };

        recognition.onend = () => {
          if (isRecordingRef.current && recognitionRef.current === recognition) {
            try {
              recognition.start();
            } catch {
              // ignore restart race
            }
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
        speechStarted = true;
      } catch {
        recognitionRef.current = null;
      }
    }

    // 2. Capture Audio Stream + Level Meter + MediaRecorder / PCM WAV Fallback
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        mediaStreamRef.current = stream;
        streamStarted = true;

        // Voice Level Meter + PCM WAV capture fallback
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext })
              .webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioContextRef.current = ctx;
            pcmSampleRateRef.current = ctx.sampleRate || 16000;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);

            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            const updateLevel = () => {
              if (!isRecordingRef.current) return;
              analyser.getByteTimeDomainData(dataArray);
              let maxDeviation = 0;
              for (let i = 0; i < dataArray.length; i++) {
                const dev = Math.abs(dataArray[i] - 128);
                if (dev > maxDeviation) maxDeviation = dev;
              }
              setMicLevel(Math.min(100, Math.round((maxDeviation / 56) * 100)));
              rafRef.current = window.requestAnimationFrame(updateLevel);
            };
            rafRef.current = window.requestAnimationFrame(updateLevel);

            if (typeof ctx.createScriptProcessor === 'function') {
              const processor = ctx.createScriptProcessor(4096, 1, 1);
              processor.onaudioprocess = (ev) => {
                if (!isRecordingRef.current) return;
                const channel = ev.inputBuffer.getChannelData(0);
                pcmChunksRef.current.push(new Float32Array(channel));
              };
              source.connect(processor);
              processor.connect(ctx.destination);
              processorRef.current = processor;
            }
          }
        } catch {
          // Visual meter / PCM fallback optional if AudioContext restricted
        }

        if (typeof MediaRecorder !== 'undefined') {
          const mimeCandidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/ogg;codecs=opus',
          ];
          const supportedMime = mimeCandidates.find((m) =>
            MediaRecorder.isTypeSupported(m)
          );
          const recorder = supportedMime
            ? new MediaRecorder(stream, { mimeType: supportedMime })
            : new MediaRecorder(stream);

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              audioChunksRef.current.push(ev.data);
            }
          };

          mediaRecorderRef.current = recorder;
          recorder.start(250);
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          micDeniedMessage =
            'El navegador bloqueó el micrófono. Permite el acceso en el candado junto a la URL o abre la app en una pestaña independiente.';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          micDeniedMessage =
            'No se detectó ningún micrófono conectado en este dispositivo.';
        } else if (name === 'NotReadableError') {
          micDeniedMessage =
            'Otra aplicación está usando el micrófono. Ciérrala e intenta de nuevo.';
        }
      }
    }

    if (!speechStarted && !streamStarted) {
      cleanupAudioResources();
      setLocalError(
        micDeniedMessage ||
          'No se pudo activar el micrófono aquí. Puedes escribir directamente o subir un archivo de audio.'
      );
      return;
    }

    isRecordingRef.current = true;
    setIsRecording(true);
    timerRef.current = window.setInterval(() => {
      secondsRef.current += 1;
      setRecordingSeconds(secondsRef.current);
    }, 1000);
  };

  const stopRecording = async () => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setIsRecording(false);

    // Stop live SpeechRecognition
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }

    // Stop MediaRecorder cleanly and wait for final chunk
    let recordedBlob: Blob | null = null;
    let recordedMime = 'audio/webm';
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    if (recorder && recorder.state !== 'inactive') {
      recordedMime = recorder.mimeType || 'audio/webm';
      await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 450);
        recorder.onstop = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        try {
          recorder.stop();
        } catch {
          window.clearTimeout(timeout);
          resolve();
        }
      });
      if (audioChunksRef.current.length > 0) {
        recordedBlob = new Blob(audioChunksRef.current, { type: recordedMime });
      }
    }

    // Fallback to PCM WAV if MediaRecorder didn't produce usable audio
    if ((!recordedBlob || recordedBlob.size < 128) && pcmChunksRef.current.length > 0) {
      recordedBlob = encodeWavFromFloat32(
        pcmChunksRef.current,
        pcmSampleRateRef.current
      );
      recordedMime = 'audio/wav';
    }

    cleanupAudioResources();

    const capturedLiveText = latestFullTranscriptRef.current.trim();
    if (capturedLiveText) {
      const prefix = baseTextRef.current ? `${baseTextRef.current} ` : '';
      setInputText(`${prefix}${capturedLiveText}`);
      setTranscribedHint(true);
      window.setTimeout(() => textInputRef.current?.focus(), 40);
      return;
    }

    if (recordedBlob && recordedBlob.size >= 128) {
      await transcribeAudioBlobOnServer(recordedBlob, recordedMime);
      return;
    }

    setLocalError(
      'No se captaron palabras en el micrófono. Habla un poco más fuerte o escribe tu mensaje.'
    );
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || loading) return;
    setLocalError(null);
    const compressed = await compressImageFile(file);
    await onSendImage(compressed.dataUrl, compressed.mimeType);
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || loading) return;
    setLocalError(null);
    if (file.size > MAX_AUDIO_CLIENT_BYTES) {
      setLocalError('El archivo de audio supera 6 MB. Sube una nota más breve.');
      return;
    }
    const dataUrl = await readFileAsDataUrl(file);
    await onSendAudio(dataUrl, file.type || 'audio/mp3', 6);
  };

  const focusFiveOptions = () => {
    window.setTimeout(() => {
      optionsMenuRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 60);
  };

  const latestKallpaIdx = [...messages]
    .reverse()
    .findIndex((m) => m.sender === 'kallpa');
  const activeButtonsMessageId =
    latestKallpaIdx >= 0
      ? messages[messages.length - 1 - latestKallpaIdx].id
      : null;

  const displayName = userName?.trim() || 'Emprendedora';

  return (
    <section
      aria-label="Asistente interactivo Kallpa"
      className={`flex flex-col bg-white overflow-hidden transition-all ${
        showDeviceFrame
          ? 'h-[690px] sm:h-[710px] rounded-[36px] border-[5px] border-[#0B3278] shadow-xl'
          : fullScreen
            ? 'flex-1 w-full h-full min-h-0'
            : 'h-[calc(100vh-145px)] min-h-[540px] rounded-2xl border border-[#D5E4FA] shadow-xs'
      }`}
    >
      {/* Dynamic Island Phone Bezel Top (only when frame shown) */}
      {showDeviceFrame && (
        <div className="bg-[#F4F6FA] pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-24 h-5 rounded-full bg-[#0A1D42]" />
        </div>
      )}

      {/* Sub-header */}
      <div className="px-4 sm:px-6 py-2.5 bg-[#F4F6FA] border-b border-[#E3ECF9] shrink-0">
        <div className="max-w-3xl mx-auto w-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onOpenTaskbar && (
              <button
                type="button"
                onClick={onOpenTaskbar}
                aria-label="Abrir barra de tareas"
                className="w-9 h-9 rounded-xl bg-white border border-[#D5E4FA] text-[#0B3278] hover:border-[#008BF8] hover:text-[#008BF8] flex items-center justify-center transition-colors shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#0A1D42] leading-tight truncate">
                Kallpa Asistente
              </p>
              <p className="text-[11px] text-[#4B628A] leading-tight truncate">
                Elige una opción o dicta un pago por micrófono
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onResetChat && (
              <button
                type="button"
                onClick={onResetChat}
                disabled={loading}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-[#D5E4FA] text-[11px] font-medium text-[#4B628A] hover:text-[#0B3278] hover:border-[#008BF8] transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden sm:inline">Reiniciar</span>
              </button>
            )}
            <button
              type="button"
              onClick={focusFiveOptions}
              className="px-2.5 py-1.5 rounded-xl bg-white border border-[#D5E4FA] text-[11px] font-semibold text-[#0B3278] hover:bg-[#008BF8] hover:text-white hover:border-[#008BF8] transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>5 opciones</span>
            </button>
          </div>
        </div>
      </div>

      {/* Message Feed on Crisp White */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 bg-white">
        <div className="max-w-3xl mx-auto w-full space-y-4">
        {/* Initial Greeting + 5-Option Interactive Selector */}
        <div className="space-y-3" ref={optionsMenuRef}>
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-full bg-[#008BF8] text-white flex items-center justify-center font-bold text-xs shrink-0 mt-0.5 shadow-xs">
              K
            </div>
            <div className="bg-[#F1F4F8] text-[#0A1D42] rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-sm leading-relaxed max-w-[85%]">
              <p>
                Hola <strong>{displayName}</strong>, ¿qué quieres abrir hoy en
                tu negocio?
              </p>
            </div>
          </div>

          {showOptionsCard && (
            <div className="pl-10 pr-1">
              <div className="bg-white border border-[#D5E4FA] rounded-2xl overflow-hidden shadow-xs">
                <div className="px-3.5 py-2 bg-[#F7FAFF] border-b border-[#E3ECF9] flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0B3278]">
                    Elige 1 de las 5 opciones
                  </span>
                  <span className="text-[11px] text-[#4B628A]">
                    Desliza izquierda para más
                  </span>
                </div>
                <div className="divide-y divide-[#E3ECF9]">
                  {FIVE_OPTIONS.map((opt) => {
                    const isActive = activeTab === opt.id;
                    const Icon = opt.Icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onSelectOption(opt.id)}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 transition-colors min-h-[44px] ${
                          isActive
                            ? 'bg-[#008BF8] text-white'
                            : 'bg-white text-[#0A1D42] hover:bg-[#EEF4FC]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-white' : 'text-[#008BF8]'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold leading-tight truncate">
                              {opt.label}
                            </p>
                            <p
                              className={`text-[11px] leading-tight truncate mt-0.5 ${
                                isActive ? 'text-white/90' : 'text-[#4B628A]'
                              }`}
                            >
                              {opt.subtitle}
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-white' : 'text-[#8BA3C7]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Conversation Messages */}
        {messages.map((msg) => {
          const isUser = msg.sender === 'user';
          const showButtons =
            !isUser &&
            msg.id === activeButtonsMessageId &&
            msg.buttons &&
            msg.buttons.length > 0;

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`flex items-end gap-2 max-w-[92%] ${
                  isUser ? 'flex-row-reverse' : 'flex-row'
                }`}
              >
                {isUser ? (
                  <div className="w-7 h-7 rounded-full bg-[#0B3278] text-white flex items-center justify-center shrink-0">
                    <User className="w-3.5 h-3.5" />
                  </div>
                ) : (
                  <div className="w-7 h-7 rounded-full bg-[#008BF8] text-white flex items-center justify-center font-bold text-[11px] shrink-0">
                    K
                  </div>
                )}

                <div
                  className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-[#C7DDFB] text-[#0A1D42] rounded-br-sm'
                      : 'bg-[#F1F4F8] text-[#0A1D42] rounded-bl-sm'
                  }`}
                >
                  {msg.imageDataUrl && (
                    <div className="mb-2 overflow-hidden rounded-xl border border-[#D5E4FA] bg-white">
                      <img
                        src={msg.imageDataUrl}
                        alt="Foto de cuadernillo subida"
                        referrerPolicy="no-referrer"
                        className="w-full max-h-44 object-contain"
                      />
                    </div>
                  )}

                  <p className="whitespace-pre-line">{msg.text}</p>

                  <div className="mt-1 flex items-center justify-end gap-2 text-[10px] text-[#4B628A] font-mono tabular-nums">
                    <span>{msg.timestamp}</span>
                  </div>
                </div>
              </div>

              {showButtons && (
                <div className="mt-2 pl-9 flex flex-wrap gap-1.5 max-w-[92%]">
                  {msg.buttons!.slice(0, 3).map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      disabled={loading}
                      onClick={() => onSendButton(btn)}
                      className="px-3 py-1.5 text-xs font-medium bg-white text-[#0B3278] border border-[#C7DDFB] rounded-xl hover:bg-[#008BF8] hover:text-white hover:border-[#008BF8] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="flex items-center gap-2 pl-9">
            <div className="bg-[#F1F4F8] rounded-2xl rounded-bl-sm px-3.5 py-2.5 text-xs text-[#4B628A] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#008BF8]" />
              <span>Procesando entrada y calculando…</span>
            </div>
          </div>
        )}

        <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Live Speech Transcription & Voice Activity Bar */}
      {(isRecording || isTranscribing || transcribedHint) && (
        <div className="px-4 sm:px-6 py-2 bg-[#EEF4FC] border-t border-[#C7DDFB] text-xs shrink-0">
          <div className="max-w-3xl mx-auto w-full space-y-1.5">
          {isRecording ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[#0B3278] font-semibold">
                  <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />
                  <span>Escuchando y transcribiendo</span>
                  <span className="font-mono tabular-nums text-[#008BF8]">
                    {recordingSeconds}s
                  </span>
                </div>

                {/* Live Voice Level Meter */}
                <div className="flex items-center gap-2">
                  <div
                    aria-hidden="true"
                    className="w-16 h-1.5 bg-white rounded-full overflow-hidden border border-[#C7DDFB]"
                  >
                    <div
                      className="h-full bg-[#008BF8] transition-all duration-75"
                      style={{ width: `${Math.max(10, micLevel)}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="px-2.5 py-1 rounded-lg bg-[#0B3278] hover:bg-[#008BF8] text-white text-[11px] font-semibold transition-colors whitespace-nowrap"
                  >
                    Detener
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-[#0A1D42] bg-white border border-[#D5E4FA] rounded-lg px-2.5 py-1.5 leading-snug">
                {liveTranscript ||
                  'Habla ahora (ej. "Pago de arreglo floral 85 soles en efectivo")…'}
              </p>
            </>
          ) : isTranscribing ? (
            <div className="flex items-center gap-2 text-[#0B3278] font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#008BF8]" />
              <span>Transcribiendo palabras de tu voz…</span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 text-[#0B3278]">
              <span className="flex items-center gap-1.5 text-[11px] font-medium">
                <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                Palabras transcritas listas en el cuadro: revisa o presiona Enviar.
              </span>
              <button
                type="button"
                onClick={() => setTranscribedHint(false)}
                className="text-[11px] text-[#4B628A] hover:text-[#0B3278] shrink-0"
              >
                Ocultar
              </button>
            </div>
          )}
          </div>
        </div>
      )}

      {/* Error Bar */}
      {(error || localError) && (
        <div
          role="alert"
          className="px-4 sm:px-6 py-2 bg-rose-50 border-t border-rose-200 text-xs text-rose-700 shrink-0"
        >
          <div className="max-w-3xl mx-auto w-full flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="leading-snug">{localError || error}</span>
          </div>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmitText}
        className="p-3 sm:px-6 bg-[#F7FAFF] border-t border-[#E3ECF9] shrink-0"
      >
        <div className="max-w-3xl mx-auto w-full flex items-center gap-2">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={handleImageUpload}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={handleAudioUpload}
        />

        <button
          type="button"
          disabled={loading || isRecording || isTranscribing}
          onClick={() => imageInputRef.current?.click()}
          title="Subir foto de cuadernillo o producto"
          aria-label="Subir foto de cuadernillo"
          className="w-10 h-10 rounded-xl bg-white border border-[#D5E4FA] flex items-center justify-center text-[#4B628A] hover:text-[#008BF8] hover:border-[#008BF8] transition-colors shrink-0 disabled:opacity-50"
        >
          <Camera className="w-4 h-4" />
        </button>

        <button
          type="button"
          disabled={loading || isRecording || isTranscribing}
          onClick={() => audioInputRef.current?.click()}
          title="Subir archivo de audio"
          aria-label="Subir archivo de audio"
          className="w-10 h-10 rounded-xl bg-white border border-[#D5E4FA] flex items-center justify-center text-[#4B628A] hover:text-[#008BF8] hover:border-[#008BF8] transition-colors shrink-0 disabled:opacity-50"
        >
          <FileAudio className="w-4 h-4" />
        </button>

        {isRecording ? (
          <button
            type="button"
            onClick={stopRecording}
            aria-label="Detener grabación y transcribir"
            className="px-3 h-10 rounded-xl bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 hover:bg-rose-700 transition-colors shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span className="font-mono tabular-nums">{recordingSeconds}s</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={loading || isTranscribing}
            onClick={startRecording}
            title="Dictar por micrófono (transcribe tus palabras)"
            aria-label="Dictar por micrófono"
            className="w-10 h-10 rounded-xl bg-white border border-[#D5E4FA] flex items-center justify-center text-[#4B628A] hover:text-[#008BF8] hover:border-[#008BF8] transition-colors shrink-0 disabled:opacity-50"
          >
            <Mic className="w-4 h-4" />
          </button>
        )}

        <input
          ref={textInputRef}
          type="text"
          value={inputText}
          onChange={(e) => {
            setInputText(e.target.value);
            if (transcribedHint) setTranscribedHint(false);
          }}
          disabled={loading || isTranscribing}
          placeholder={
            isRecording
              ? 'Dicta ahora… tus palabras aparecerán aquí'
              : isTranscribing
                ? 'Transcribiendo palabras…'
                : 'Di o escribe un pago en efectivo…'
          }
          className="flex-1 h-10 px-3 text-sm bg-white border border-[#D5E4FA] rounded-xl text-[#0A1D42] placeholder:text-[#8BA3C7] focus:outline-none focus:border-[#008BF8] transition-colors min-w-0"
        />

        <button
          type="submit"
          disabled={loading || isRecording || isTranscribing || !inputText.trim()}
          aria-label="Enviar mensaje"
          className="h-10 px-3.5 rounded-xl bg-[#008BF8] text-white text-sm font-medium flex items-center gap-1.5 hover:bg-[#0B3278] transition-colors shrink-0 disabled:opacity-40"
        >
          <Send className="w-4 h-4" />
        </button>
        </div>
      </form>
    </section>
  );
};
