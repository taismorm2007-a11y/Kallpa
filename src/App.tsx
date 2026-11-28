import { useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithPopup,
  reauthenticateWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ArrowLeft,
  BarChart3,
  Calculator,
  CalendarDays,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  Menu,
  MessageSquare,
  RotateCcw,
  Users,
  X,
} from 'lucide-react';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  ActiveTab,
  BlockCategory,
  BusinessRecord,
  DashboardSummary,
  KallpaDatabase,
  PricingCalculationRequest,
  QuickButton,
  SavedQuote,
  WhatsAppClientMessage,
} from './types/kallpa';
import { auth, googleProvider } from './firebase';
import { authFetch } from './services/apiClient';
import {
  clearWhatsappMessagesInFirestore,
  createEmptySemanaClient,
  createMinkaShiftInFirestore,
  createSuggestedSemanaClient,
  deleteMinkaShiftFromFirestore,
  deleteQuoteFromFirestore,
  deleteRecordFromFirestore,
  ensureUserWorkspace,
  persistChatTurnToFirestore,
  replaceSemanaInFirestore,
  resetChatConversationInFirestore,
  saveQuoteToFirestore,
  saveWhatsappImportToFirestore,
  setWhatsappAuthInFirestore,
  subscribeUserDatabase,
  syncWhatsappTransferInFirestore,
  toggleMinkaShiftInFirestore,
  toggleSemanaDayInFirestore,
  type RegistrationMetadata,
} from './services/firestoreStore';
import {
  computeDashboardSummary,
  extractConceptFromTransferClient,
  getTodayDateISOClient,
} from './utils/summaryCalc';
import { AuthScreen } from './components/AuthScreen';
import { WhatsAppSimulator } from './components/WhatsAppSimulator';
import { MiSemaforoPanel } from './components/MiSemaforoPanel';
import { CalculadoraPreciosPanel } from './components/CalculadoraPreciosPanel';
import { MiSemanaPanel } from './components/MiSemanaPanel';
import { RedMinkaPanel } from './components/RedMinkaPanel';
import { HistorialPanel } from './components/HistorialPanel';

type ViewMode = 'chat' | 'panel';

const TASKBAR_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'semaforo', label: 'Mi Semáforo', Icon: BarChart3 },
  { id: 'historial', label: 'Ingresos', Icon: FileSpreadsheet },
  { id: 'precios', label: 'Precios y Recetas', Icon: Calculator },
  { id: 'semana', label: 'Mi Semana', Icon: CalendarDays },
  { id: 'minka', label: 'Red Minka', Icon: Users },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('semaforo');
  const [viewMode, setViewMode] = useState<ViewMode>('chat');
  const [taskbarOpen, setTaskbarOpen] = useState(false);

  const [db, setDb] = useState<KallpaDatabase | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkPassOpen, setLinkPassOpen] = useState(false);
  const [linkPass, setLinkPass] = useState('');
  const [linkPassConfirm, setLinkPassConfirm] = useState('');
  const [linkPassLoading, setLinkPassLoading] = useState(false);
  const [linkPassMsg, setLinkPassMsg] = useState<{
    type: 'ok' | 'err' | 'provider';
    text: string;
  } | null>(null);
  const [hasPasswordLinked, setHasPasswordLinked] = useState(false);

  const pendingRegMetaRef = useRef<RegistrationMetadata | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let unsubFirestore: (() => void) | null = null;
    let cancelled = false;

    const unsubAuth = onAuthStateChanged(auth, async (nextUser) => {
      if (unsubFirestore) {
        unsubFirestore();
        unsubFirestore = null;
      }

      if (!nextUser) {
        if (!cancelled) {
          setUser(null);
          setDb(null);
          setSummary(null);
          setWorkspaceLoading(false);
          setAuthReady(true);
          setViewMode('chat');
          setTaskbarOpen(false);
        }
        return;
      }

      if (!cancelled) {
        try {
          window.localStorage.setItem('kallpa_has_account', '1');
        } catch {
          // Ignore storage restrictions
        }
        setHasPasswordLinked(
          Array.isArray(nextUser.providerData) &&
            nextUser.providerData.some((p) => p.providerId === 'password')
        );
        setUser(nextUser);
        setAuthReady(true);
        setWorkspaceLoading(true);
        setError(null);
        setViewMode('chat');
      }

      try {
        const regMeta = pendingRegMetaRef.current ?? undefined;
        pendingRegMetaRef.current = null;
        try {
          await ensureUserWorkspace(nextUser, regMeta);
        } catch (firstErr) {
          const msg =
            firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
          if (
            msg.includes('permission') ||
            msg.includes('unauthenticated') ||
            msg.includes('token')
          ) {
            await nextUser.getIdToken(true);
            await ensureUserWorkspace(nextUser, regMeta);
          } else {
            throw firstErr;
          }
        }
        if (cancelled) return;

        unsubFirestore = subscribeUserDatabase(nextUser.uid, (nextDb) => {
          if (cancelled) return;
          setDb(nextDb);
          setSummary(computeDashboardSummary(nextDb));
          setWorkspaceLoading(false);
        });
      } catch (err) {
        if (!cancelled) {
          setFatalError(
            err instanceof Error ? err : new Error('Error de base de datos.')
          );
          setWorkspaceLoading(false);
        }
      }
    });

    return () => {
      cancelled = true;
      unsubAuth();
      if (unsubFirestore) unsubFirestore();
    };
  }, []);

  if (fatalError) {
    throw fatalError;
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F2F6FC] flex items-center justify-center p-6">
        <div className="w-48 h-2 bg-[#D5E4FA] rounded-full overflow-hidden">
          <div className="w-1/2 h-full bg-[#008BF8] animate-pulse rounded-full" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onRegisteredWithMeta={(meta) => {
          pendingRegMetaRef.current = meta;
        }}
      />
    );
  }

  const sendChatRequest = async (body: Record<string, unknown>) => {
    if (!db || !user) return;
    setChatLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ ...body, clientDb: db }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Error al procesar el mensaje.');
      }

      const updatedDb = data.db as KallpaDatabase;
      const mutations = data.mutations ?? {};

      await persistChatTurnToFirestore(user.uid, {
        userMessage: data.userMessage,
        replyMessage: data.replyMessage,
        addedRecord: mutations.addedRecord,
        addedQuote: mutations.addedQuote,
        addedRespiro: mutations.addedRespiro,
        changedSemanaDay: mutations.changedSemanaDay,
        profileUpdated: Boolean(mutations.profileUpdated),
        updatedProfile: updatedDb.emprendedora,
        draftsChanged: Boolean(mutations.draftsChanged),
        pendingConfirmation: updatedDb.pendingConfirmation,
        pendingQuoteDraft: updatedDb.pendingQuoteDraft,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error al enviar el mensaje.'
      );
    } finally {
      setChatLoading(false);
    }
  };

  const handleSendText = async (text: string) => {
    await sendChatRequest({ inputType: 'text', text });
  };

  const handleSendButton = async (button: QuickButton) => {
    await sendChatRequest({
      inputType: 'button',
      buttonPayload: button.payload,
      text: button.label,
    });
  };

  const handleSendAudio = async (
    audioBase64: string,
    audioMimeType: string,
    audioDurationSec: number
  ) => {
    await sendChatRequest({
      inputType: 'audio',
      audioBase64,
      audioMimeType,
      audioDurationSec,
    });
  };

  const handleSendImage = async (
    imageBase64: string,
    imageMimeType: string,
    caption?: string
  ) => {
    await sendChatRequest({
      inputType: 'image',
      imageBase64,
      imageMimeType,
      text: caption,
    });
  };

  const handleResetDemo = async () => {
    if (!user) return;
    setChatLoading(true);
    setError(null);
    try {
      await resetChatConversationInFirestore(user.uid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al reiniciar.');
    } finally {
      setChatLoading(false);
    }
  };

  const handleToggleSemanaBlock = async (
    dia: string,
    slot: 'manana' | 'tarde' | 'noche',
    category?: BlockCategory
  ) => {
    if (!user || !db) return;
    await toggleSemanaDayInFirestore(user.uid, db.semana, dia, slot, category);
  };

  const handleClearSemana = async () => {
    if (!user) return;
    await replaceSemanaInFirestore(user.uid, createEmptySemanaClient());
  };

  const handleSuggestSemana = async () => {
    if (!user) return;
    await replaceSemanaInFirestore(user.uid, createSuggestedSemanaClient());
  };

  const handleSaveQuote = async (req: PricingCalculationRequest) => {
    if (!user) return;
    const res = await authFetch('/api/pricing/calculate', {
      method: 'POST',
      body: JSON.stringify({ ...req, stateless: true, saveQuote: false }),
    });
    if (res.ok) {
      const data = await res.json();
      const savedQuote: SavedQuote = {
        ...data.result,
        id: `quote-${Date.now()}`,
        fechaISO: data.fechaISO || getTodayDateISOClient(0),
        materiales: req.materiales,
      };
      await saveQuoteToFirestore(user.uid, savedQuote);
    }
  };

  const handleDeleteQuote = async (id: string) => {
    if (!user) return;
    await deleteQuoteFromFirestore(user.uid, id);
  };

  const handleToggleMinkaShift = async (id: string) => {
    if (!user || !db) return;
    const shift = db.minkaShifts.find((s) => s.id === id);
    if (!shift) return;
    await toggleMinkaShiftInFirestore(user.uid, shift);
  };

  const handleCreateMinkaShift = async (payload: {
    vecina: string;
    zona: string;
    dia: string;
    horario: string;
    horas: number;
    tipo: 'ofrece' | 'solicita';
  }) => {
    if (!user) return;
    await createMinkaShiftInFirestore(user.uid, payload);
  };

  const handleDeleteMinkaShift = async (id: string) => {
    if (!user) return;
    await deleteMinkaShiftFromFirestore(user.uid, id);
  };

  const handleDeleteRecord = async (id: string) => {
    if (!user) return;
    await deleteRecordFromFirestore(user.uid, id);
  };

  const handleAuthorizeWhatsapp = async (authorized: boolean) => {
    if (!user) return;
    await setWhatsappAuthInFirestore(user.uid, authorized);
  };

  const handleImportWhatsappTxt = async (
    content: string,
    fileName: string,
    autoAddTransfers: boolean
  ) => {
    if (!user || !db) return null;
    const existingMessageSignatures = db.whatsapp.mensajesClientes.map(
      (m) => `${m.fechaTexto}|${m.horaTexto}|${m.usuario}|${m.mensaje}`
    );
    const existingRecordSignatures = db.records.map(
      (r) => `${r.fechaISO}|${r.hora}|${r.textoOriginal}`
    );

    const res = await authFetch('/api/whatsapp/parse-txt', {
      method: 'POST',
      body: JSON.stringify({
        authorized: db.whatsapp.accesoAutorizado,
        content,
        fileName,
        autoAddTransfers,
        existingMessageSignatures,
        existingRecordSignatures,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'No se pudo procesar el chat .txt.');
    }

    const newMessages = (data.newMessages ?? []) as WhatsAppClientMessage[];
    const newTransferRecords = (data.newTransferRecords ?? []) as BusinessRecord[];

    await saveWhatsappImportToFirestore(
      user.uid,
      fileName,
      newMessages,
      newTransferRecords
    );

    return data.stats ?? null;
  };

  const handleSyncWhatsappTransfer = async (id: string) => {
    if (!user || !db) return;
    const msg = db.whatsapp.mensajesClientes.find((m) => m.id === id);
    if (!msg) return;
    const concept = extractConceptFromTransferClient(msg.mensaje, msg.usuario);
    await syncWhatsappTransferInFirestore(user.uid, msg, concept);
  };

  const handleClearWhatsappMessages = async () => {
    if (!user) return;
    await clearWhatsappMessagesInFirestore(user.uid);
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleLinkEmailPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;
    setLinkPassMsg(null);
    if (linkPass.length < 6) {
      setLinkPassMsg({
        type: 'err',
        text: 'La contraseña debe tener al menos 6 caracteres.',
      });
      return;
    }
    if (linkPass !== linkPassConfirm) {
      setLinkPassMsg({
        type: 'err',
        text: 'Las contraseñas no coinciden.',
      });
      return;
    }
    setLinkPassLoading(true);
    try {
      const cred = EmailAuthProvider.credential(user.email, linkPass);
      try {
        await linkWithCredential(user, cred);
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (code === 'auth/requires-recent-login') {
          try {
            await reauthenticateWithPopup(user, googleProvider);
          } catch (reauthErr) {
            await reauthenticateWithRedirect(user, googleProvider);
          }
          await linkWithCredential(user, cred);
        } else {
          throw err;
        }
      }
      setLinkPass('');
      setLinkPassConfirm('');
      setHasPasswordLinked(true);
      setLinkPassMsg({
        type: 'ok',
        text: `Listo. Ya puedes entrar con ${user.email} y tu contraseña.`,
      });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (
        code === 'auth/operation-not-allowed' ||
        msg.includes('operation-not-allowed') ||
        msg.includes('PASSWORD_LOGIN_DISABLED')
      ) {
        setLinkPassMsg({
          type: 'provider',
          text: 'Primero activa "Correo electrónico/contraseña" en Firebase Console -> Authentication -> Sign-in method.',
        });
      } else if (code === 'auth/credential-already-in-use' || code === 'auth/provider-already-linked') {
        setHasPasswordLinked(true);
        setLinkPassMsg({
          type: 'ok',
          text: `Tu correo ${user.email} ya tiene una contraseña vinculada.`,
        });
      } else {
        setLinkPassMsg({
          type: 'err',
          text: 'No se pudo guardar la contraseña. Intenta de nuevo.',
        });
      }
    } finally {
      setLinkPassLoading(false);
    }
  };

  const handleSelectWorkspaceOption = (tab: ActiveTab) => {
    setActiveTab(tab);
    setViewMode('panel');
    setTaskbarOpen(false);
  };

  // Horizontal swipe gesture handling to open/close left taskbar
  const startSwipe = (x: number, y: number, target: EventTarget | null) => {
    if (
      target instanceof HTMLElement &&
      target.closest('table, input, textarea, select')
    ) {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = { x, y };
  };

  const endSwipe = (x: number, y: number) => {
    if (!swipeStartRef.current) return;
    const dx = x - swipeStartRef.current.x;
    const dy = y - swipeStartRef.current.y;
    swipeStartRef.current = null;

    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.4) return;

    if (dx > 0) {
      if (!taskbarOpen) setTaskbarOpen(true);
    } else {
      if (taskbarOpen) setTaskbarOpen(false);
    }
  };

  const rawHandle = user.email?.endsWith('@usuarios.kallpa.app')
    ? user.email.replace('@usuarios.kallpa.app', '')
    : user.email;
  const accountLabel =
    db?.emprendedora.nombre || user.displayName || rawHandle || 'Mi cuenta';

  const activeOptionLabel =
    TASKBAR_ITEMS.find((t) => t.id === activeTab)?.label ?? 'Mi Semáforo';

  const renderWorkspacePanel = () => {
    if (!db || !summary) return null;

    return (
      <div className="max-w-6xl mx-auto w-full space-y-6">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setViewMode('chat')}
            className="px-3.5 py-2 rounded-xl bg-white border border-[#D5E4FA] text-xs font-semibold text-[#0B3278] hover:bg-[#008BF8] hover:text-white hover:border-[#008BF8] transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver al Asistente (5 opciones)</span>
          </button>
          <span className="text-xs font-semibold text-[#0B3278]">
            {activeOptionLabel}
          </span>
        </div>

        <div className="bg-white border border-[#D5E4FA] rounded-2xl p-4 sm:p-6 shadow-xs">
          {activeTab === 'semaforo' && (
            <MiSemaforoPanel
              summary={summary}
              respiroHistory={db.respiroHistory}
              onQuickPrompt={handleSendText}
            />
          )}

          {activeTab === 'precios' && (
            <CalculadoraPreciosPanel
              initialBusinessType={db.emprendedora.tipoEmprendimiento}
              savedQuotes={db.quotes}
              pendingQuoteDraft={db.pendingQuoteDraft}
              onSaveQuote={handleSaveQuote}
              onDeleteQuote={handleDeleteQuote}
              onSendToChat={handleSendText}
            />
          )}

          {activeTab === 'semana' && (
            <MiSemanaPanel
              semana={db.semana}
              summary={summary}
              onToggleBlock={handleToggleSemanaBlock}
              onClearCalendar={handleClearSemana}
              onSuggestCalendar={handleSuggestSemana}
              onQuickPrompt={handleSendText}
            />
          )}

          {activeTab === 'minka' && (
            <RedMinkaPanel
              shifts={db.minkaShifts}
              bancoHoras={summary.bancoHorasMinka}
              onToggleShift={handleToggleMinkaShift}
              onDeleteShift={handleDeleteMinkaShift}
              onCreateShift={handleCreateMinkaShift}
            />
          )}

          {activeTab === 'historial' && (
            <HistorialPanel
              records={db.records}
              summary={summary}
              regimenSugerido={db.emprendedora.regimenSugerido}
              whatsapp={db.whatsapp}
              onAuthorizeWhatsapp={handleAuthorizeWhatsapp}
              onImportWhatsappTxt={handleImportWhatsappTxt}
              onSyncWhatsappTransfer={handleSyncWhatsappTransfer}
              onClearWhatsappMessages={handleClearWhatsappMessages}
              onDeleteRecord={handleDeleteRecord}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`${
        viewMode === 'chat' ? 'h-screen overflow-hidden' : 'min-h-screen'
      } bg-[#F2F6FC] text-[#0A1D42] flex flex-col relative overflow-x-hidden`}
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) startSwipe(t.clientX, t.clientY, e.target);
      }}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        if (t) endSwipe(t.clientX, t.clientY);
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.clientX > 80) return;
        startSwipe(e.clientX, e.clientY, e.target);
      }}
      onPointerUp={(e) => {
        endSwipe(e.clientX, e.clientY);
      }}
    >
      {/* Top Header with 3-Stripe Menu Button pinned Top-Left */}
      <header className="bg-white border-b border-[#D5E4FA] px-3 sm:px-5 py-2.5 sticky top-0 z-30 shrink-0">
        <div className="w-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setTaskbarOpen((v) => !v)}
              aria-label="Abrir menú de tareas"
              className="w-9 h-9 rounded-xl bg-[#0B3278] hover:bg-[#008BF8] text-white flex items-center justify-center transition-colors shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <a
              href="#inicio"
              onClick={(e) => {
                e.preventDefault();
                setViewMode('chat');
              }}
              className="flex items-center gap-2 whitespace-nowrap"
            >
              <span className="w-7 h-7 rounded-full bg-[#008BF8] text-white flex items-center justify-center font-bold text-xs">
                K
              </span>
              <span className="text-lg font-bold tracking-tight text-[#0B3278]">
                Kallpa
              </span>
            </a>
          </div>

          <p className="hidden sm:block text-xs font-medium text-[#4B628A] truncate">
            {accountLabel}
            {viewMode === 'panel' ? ` · ${activeOptionLabel}` : ''}
          </p>

          <button
            type="button"
            onClick={handleSignOut}
            className="px-3 py-1.5 text-xs font-semibold text-[#0B3278] hover:text-white bg-[#EEF4FC] hover:bg-[#0B3278] border border-[#C7DDFB] rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Swipeable Left Taskbar Drawer Overlay */}
      {taskbarOpen && (
        <div className="fixed inset-0 z-50 flex">
          <aside
            aria-label="Barra de tareas deslizable"
            className="w-72 max-w-[85vw] bg-[#0B3278] text-white h-full flex flex-col justify-between p-4 shadow-2xl border-r border-white/10"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-white/15">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#008BF8] text-white flex items-center justify-center font-bold text-sm">
                    K
                  </div>
                  <div>
                    <p className="text-sm font-bold leading-tight">Kallpa</p>
                    <p className="text-[11px] text-[#C7DDFB] truncate max-w-[140px]">
                      {accountLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTaskbarOpen(false)}
                  aria-label="Cerrar barra de tareas"
                  className="p-1.5 rounded-lg text-[#C7DDFB] hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('chat');
                    setTaskbarOpen(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 transition-colors ${
                    viewMode === 'chat'
                      ? 'bg-[#008BF8] text-white'
                      : 'text-[#E3ECF9] hover:bg-white/10'
                  }`}
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span>Asistente y 5 opciones</span>
                </button>

                <div className="pt-2 pb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-[#C7DDFB]/75">
                  Opciones del negocio
                </div>

                {TASKBAR_ITEMS.map(({ id, label, Icon }) => {
                  const active = viewMode === 'panel' && activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectWorkspaceOption(id)}
                      className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium flex items-center gap-2.5 transition-colors ${
                        active
                          ? 'bg-[#008BF8] text-white font-semibold'
                          : 'text-[#E3ECF9] hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-white/15 space-y-2">
              {user.email && !user.email.endsWith('@usuarios.kallpa.app') && (
                <div className="space-y-1.5">
                  {hasPasswordLinked ? (
                    <div className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-[11px] text-emerald-100 flex items-center gap-2">
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        Contraseña activa ({user.email})
                      </span>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setLinkPassOpen((v) => !v);
                          setLinkPassMsg(null);
                        }}
                        className="w-full px-3 py-2 rounded-xl text-left text-xs text-[#E3ECF9] hover:bg-white/10 flex items-center gap-2"
                      >
                        <KeyRound className="w-3.5 h-3.5 shrink-0" />
                        <span>Crear contraseña para mi correo</span>
                      </button>

                      {linkPassOpen && (
                        <form
                          onSubmit={handleLinkEmailPassword}
                          className="p-2.5 rounded-xl bg-white/10 space-y-2 text-[11px]"
                        >
                          <p className="text-[#C7DDFB] leading-snug">
                            Entra luego directo con <strong>{user.email}</strong> y tu contraseña:
                          </p>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={linkPass}
                            onChange={(e) => setLinkPass(e.target.value)}
                            placeholder="Nueva contraseña (mín. 6)"
                            className="w-full h-8 px-2.5 rounded-lg bg-white text-[#0A1D42] placeholder:text-[#6D85AD] focus:outline-none"
                          />
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={linkPassConfirm}
                            onChange={(e) => setLinkPassConfirm(e.target.value)}
                            placeholder="Repite la contraseña"
                            className="w-full h-8 px-2.5 rounded-lg bg-white text-[#0A1D42] placeholder:text-[#6D85AD] focus:outline-none"
                          />
                          {linkPassMsg && (
                            <p
                              className={`text-[11px] leading-snug ${
                                linkPassMsg.type === 'ok'
                                  ? 'text-emerald-200'
                                  : 'text-amber-200'
                              }`}
                            >
                              {linkPassMsg.text}{' '}
                              {linkPassMsg.type === 'provider' && (
                                <a
                                  href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="underline font-semibold text-white"
                                >
                                  Abrir Firebase Console
                                </a>
                              )}
                            </p>
                          )}
                          <button
                            type="submit"
                            disabled={linkPassLoading}
                            className="w-full h-8 rounded-lg bg-[#008BF8] hover:bg-[#0074D4] text-white font-semibold disabled:opacity-50"
                          >
                            {linkPassLoading ? 'Guardando…' : 'Guardar contraseña'}
                          </button>
                        </form>
                      )}
                    </>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  void handleResetDemo();
                  setTaskbarOpen(false);
                }}
                className="w-full px-3 py-2 rounded-xl text-left text-xs text-[#C7DDFB] hover:bg-white/10 flex items-center gap-2"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reiniciar conversación</span>
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-white bg-white/10 hover:bg-rose-600/80 flex items-center gap-2 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          </aside>

          <button
            type="button"
            aria-label="Cerrar menú lateral"
            onClick={() => setTaskbarOpen(false)}
            className="flex-1 bg-[#0A1D42]/45 backdrop-blur-[1px]"
          />
        </div>
      )}

      {/* Main Full-Screen Workspace */}
      <main
        className={`flex-1 w-full flex flex-col min-h-0 ${
          viewMode === 'panel' ? 'px-4 sm:px-6 py-5' : ''
        }`}
      >
        {workspaceLoading || !db || !summary ? (
          <div className="flex-1 w-full p-6 flex items-center justify-center bg-white">
            <div className="w-48 h-2 bg-[#D5E4FA] rounded-full overflow-hidden">
              <div className="w-1/2 h-full bg-[#008BF8] animate-pulse rounded-full" />
            </div>
          </div>
        ) : viewMode === 'chat' ? (
          <WhatsAppSimulator
            messages={db.messages}
            loading={chatLoading}
            error={error}
            activeTab={activeTab}
            userName={accountLabel}
            showDeviceFrame={false}
            fullScreen={true}
            onSelectOption={handleSelectWorkspaceOption}
            onResetChat={handleResetDemo}
            onSendText={handleSendText}
            onSendButton={handleSendButton}
            onSendAudio={handleSendAudio}
            onSendImage={handleSendImage}
          />
        ) : (
          renderWorkspacePanel()
        )}
      </main>
    </div>
  );
}
