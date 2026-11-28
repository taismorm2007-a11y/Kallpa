import React from 'react';
import { signOut } from 'firebase/auth';
import { AlertTriangle, LogOut, RotateCcw } from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

function extractReadableError(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed?.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {
    // Plain error message
  }
  return raw;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Ocurrió un error inesperado.',
    };
  }

  private handleResetSession = async () => {
    try {
      await signOut(auth);
    } catch {
      // Ignore signOut errors and force reload to login screen
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const readable = extractReadableError(this.state.errorMessage);
      const lower = readable.toLowerCase();

      let friendly =
        'No pudimos completar esta operación en tu base de datos. Intenta recargar o volver a iniciar sesión.';
      let upgradeUrl: string | null = null;

      if (
        lower.includes('quota exceeded') ||
        lower.includes('resource_exhausted') ||
        lower.includes('free daily read units')
      ) {
        friendly =
          'Se alcanzó el límite diario gratuito de lecturas/escrituras de tu base de datos en Firebase. Se restablece automáticamente al día siguiente.';
        if (lower.includes('free daily read units')) {
          upgradeUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
        }
      } else if (
        lower.includes('missing or insufficient permissions') ||
        lower.includes('permission_denied') ||
        lower.includes('unauthenticated')
      ) {
        friendly =
          'Tu sesión anterior venció o no tiene permiso vigente para leer este espacio. Cierra sesión y vuelve a entrar para renovarla.';
      } else if (
        lower.includes('client is offline') ||
        lower.includes('unavailable') ||
        lower.includes('network')
      ) {
        friendly =
          'No se pudo conectar con la base de datos en este momento. Revisa tu conexión a internet e intenta recargar.';
      }

      return (
        <div className="min-h-screen bg-[#F2F6FC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#D6E4F8] rounded-2xl p-6 shadow-sm space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 text-rose-600" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-[#0B3278]">
                Algo salió mal con tu sesión
              </h2>
              <p className="text-sm text-[#4B628A] leading-relaxed">
                {friendly}
              </p>
              {readable && (
                <p className="text-[11px] text-[#6D85AD] bg-[#F7FAFF] border border-[#E3ECF9] rounded-lg px-2.5 py-1.5 break-words">
                  Detalle: {readable.slice(0, 220)}
                </p>
              )}
              {upgradeUrl && (
                <p className="text-xs pt-1">
                  <a
                    href={upgradeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#008BF8] underline font-medium"
                  >
                    Ver estado de cuota en Firebase Console
                  </a>
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#008BF8] hover:bg-[#0074D4] rounded-xl transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Recargar Kallpa
              </button>
              <button
                type="button"
                onClick={() => {
                  void this.handleResetSession();
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#0B3278] bg-[#EEF4FC] hover:bg-[#DCE9FB] border border-[#CFE0F8] rounded-xl transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Cerrar sesión y entrar de nuevo
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
