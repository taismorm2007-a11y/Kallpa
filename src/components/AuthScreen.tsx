import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MessageCircle,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, googleProvider } from '../firebase';
import type { EmprendimientoTipo } from '../types/kallpa';
import type { RegistrationMetadata } from '../services/firestoreStore';

interface AuthScreenProps {
  onRegisteredWithMeta: (meta: RegistrationMetadata | null) => void;
}

type AuthMode = 'login' | 'register';

const RUBROS: Array<{ id: EmprendimientoTipo; label: string }> = [
  { id: 'comida', label: 'Comida y pastelería' },
  { id: 'ropa', label: 'Ropa y costura' },
  { id: 'calzado', label: 'Calzado y cuero' },
  { id: 'otros', label: 'Florería, artesanía u otros' },
];

const INTERNAL_USERNAME_DOMAIN = 'usuarios.kallpa.app';
const HAS_ACCOUNT_PREF_KEY = 'kallpa_has_account';
const FIREBASE_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

function getInitialAuthMode(): AuthMode {
  try {
    return window.localStorage.getItem(HAS_ACCOUNT_PREF_KEY) === '1'
      ? 'login'
      : 'register';
  } catch {
    return 'register';
  }
}

function rememberHasAccount(): void {
  try {
    window.localStorage.setItem(HAS_ACCOUNT_PREF_KEY, '1');
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

function normalizeUsernameHandle(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._-]/g, '');
}

function isValidUsernameHandle(handle: string): boolean {
  return (
    handle.length >= 3 &&
    handle.length <= 32 &&
    /^[a-z0-9._-]+$/.test(handle) &&
    !/^\.|\.$|\.\./.test(handle)
  );
}

function isOperationNotAllowedError(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : '';
  return (
    code === 'auth/operation-not-allowed' ||
    msg.includes('operation-not-allowed') ||
    msg.includes('PASSWORD_LOGIN_DISABLED')
  );
}

function mapAuthError(err: unknown, mode: AuthMode): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : '';

  if (isOperationNotAllowedError(err)) {
    return 'El acceso con correo/usuario y contraseña aún no está activado en tu proyecto de Firebase.';
  }
  if (
    code === 'auth/email-already-in-use' ||
    msg.includes('email-already-in-use')
  ) {
    return 'Ese correo o usuario ya está registrado. Cambia a "Iniciar sesión" para entrar con tu contraseña.';
  }
  if (
    code === 'auth/invalid-email' ||
    msg.includes('invalid-email')
  ) {
    return 'El correo electrónico no tiene un formato válido.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    msg.includes('invalid-credential')
  ) {
    return 'Correo/usuario o contraseña incorrectos. Si te registraste con Google, entra con Google una vez y crea tu contraseña de correo en el menú.';
  }
  if (code === 'auth/weak-password' || msg.includes('weak-password')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (code === 'auth/too-many-requests' || msg.includes('too-many-requests')) {
    return 'Demasiados intentos seguidos. Espera un par de minutos e intenta de nuevo.';
  }
  if (msg.includes('popup-closed-by-user')) {
    return 'Cerraste la ventana de Google antes de terminar.';
  }
  if (msg.includes('popup-blocked')) {
    return 'Tu navegador bloqueó la ventana emergente. Permite ventanas emergentes e intenta de nuevo.';
  }
  return mode === 'register'
    ? 'No se pudo completar el registro. Verifica tus datos e intenta nuevamente.'
    : 'No se pudo iniciar sesión. Verifica tus datos e intenta nuevamente.';
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onRegisteredWithMeta,
}) => {
  const [mode, setMode] = useState<AuthMode>(getInitialAuthMode);
  const [registerStep, setRegisterStep] = useState<1 | 2>(1);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [nombre, setNombre] = useState('');
  const [negocio, setNegocio] = useState('');
  const [ciudad, setCiudad] = useState('');
  const [tipoEmprendimiento, setTipoEmprendimiento] =
    useState<EmprendimientoTipo>('comida');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const handleNextRegisterStep = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!nombre.trim() || !negocio.trim()) {
      setError(
        'Ingresa tu nombre y el nombre de tu negocio para continuar al paso 2.'
      );
      return;
    }
    setRegisterStep(2);
  };

  const handleUsernamePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setProviderDisabled(false);

    const trimmedIdentifier = username.trim();
    const isEmailInput = trimmedIdentifier.includes('@');

    let authEmail = '';
    let handleForMeta: string | undefined;

    if (isEmailInput) {
      if (!isValidEmail(trimmedIdentifier)) {
        setError('Ingresa un correo electrónico válido (ej. tucorreo@gmail.com).');
        return;
      }
      authEmail = trimmedIdentifier.toLowerCase();
    } else {
      const handle = normalizeUsernameHandle(trimmedIdentifier);
      if (!isValidUsernameHandle(handle)) {
        setError(
          'Ingresa un correo válido o un usuario de 3 a 32 caracteres (solo letras, números, punto o guion).'
        );
        return;
      }
      authEmail = `${handle}@${INTERNAL_USERNAME_DOMAIN}`;
      handleForMeta = handle;
    }

    if (password.length < 6) {
      setError('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (mode === 'register' && (!nombre.trim() || !negocio.trim())) {
      setError('Completa tu nombre y el nombre de tu negocio en el paso 1.');
      setRegisterStep(1);
      return;
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        onRegisteredWithMeta({
          username: handleForMeta,
          nombre: nombre.trim(),
          negocio: negocio.trim(),
          ciudad: ciudad.trim(),
          tipoEmprendimiento,
        });
        const cred = await createUserWithEmailAndPassword(
          auth,
          authEmail,
          password
        );
        if (nombre.trim()) {
          await updateProfile(cred.user, {
            displayName: nombre.trim().slice(0, 60),
          });
        }
        rememberHasAccount();
      } else {
        onRegisteredWithMeta(null);
        await signInWithEmailAndPassword(auth, authEmail, password);
        rememberHasAccount();
      }
    } catch (err) {
      onRegisteredWithMeta(null);
      if (isOperationNotAllowedError(err)) {
        setProviderDisabled(true);
      }
      setError(mapAuthError(err, mode));
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMessage(null);
    setProviderDisabled(false);
    const trimmed = username.trim().toLowerCase();
    if (!isValidEmail(trimmed)) {
      setError(
        'Escribe primero tu correo electrónico (ej. tucorreo@gmail.com) para enviarte el enlace de recuperación.'
      );
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, trimmed);
      setInfoMessage(
        `Te enviamos un correo a ${trimmed} para crear o restablecer tu contraseña. Revisa también Spam.`
      );
    } catch (err) {
      if (isOperationNotAllowedError(err)) {
        setProviderDisabled(true);
      }
      setError(mapAuthError(err, 'login'));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    setError(null);
    setInfoMessage(null);
    setProviderDisabled(false);
    setLoading(true);
    try {
      if (
        mode === 'register' &&
        (nombre.trim() || negocio.trim() || ciudad.trim())
      ) {
        onRegisteredWithMeta({
          nombre: nombre.trim(),
          negocio: negocio.trim(),
          ciudad: ciudad.trim(),
          tipoEmprendimiento,
        });
      } else {
        onRegisteredWithMeta(null);
      }
      await signInWithPopup(auth, googleProvider);
      rememberHasAccount();
    } catch (err) {
      onRegisteredWithMeta(null);
      setError(mapAuthError(err, mode));
      setLoading(false);
    }
  };

  const selectedRubroLabel =
    RUBROS.find((r) => r.id === tipoEmprendimiento)?.label ?? '';

  return (
    <div className="min-h-screen bg-[#F2F6FC] relative overflow-hidden flex items-center justify-center p-4 sm:p-6">
      {/* Geometric Blue Circle Backdrop matching reference visual */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-32 top-1/2 -translate-y-1/2 w-[560px] h-[560px] rounded-full bg-[#008BF8]"
      />

      <div className="relative z-10 max-w-4xl w-full bg-white border border-[#D5E4FA] rounded-3xl overflow-hidden shadow-lg grid grid-cols-1 md:grid-cols-12">
        {/* Left Navy Brand Panel */}
        <div className="md:col-span-5 bg-[#0B3278] text-white p-7 flex flex-col justify-between gap-6">
          <div className="space-y-6">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-[#008BF8] flex items-center justify-center shrink-0">
                <MessageCircle className="w-4 h-4 text-white" />
              </div>
              <span className="text-xl font-bold tracking-tight">Kallpa</span>
            </div>

            <h1 className="text-2xl font-bold leading-snug text-balance">
              Tu negocio crece, tu familia y tú también
            </h1>
          </div>

          <p className="text-xs text-blue-200/90 border-t border-white/15 pt-4 leading-relaxed">
            Organiza tus ingresos, pagos en efectivo por voz, precios por rubro
            y horarios desde celular, tablet o escritorio.
          </p>
        </div>

        {/* Right Register / Login Form */}
        <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center bg-white">
          <div className="flex p-1 bg-[#EEF4FC] border border-[#D5E4FA] rounded-xl mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                setInfoMessage(null);
                setProviderDisabled(false);
              }}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
                mode === 'register'
                  ? 'bg-[#008BF8] text-white'
                  : 'text-[#4B628A] hover:text-[#0B3278]'
              }`}
            >
              Crear cuenta (Registro)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setInfoMessage(null);
                setProviderDisabled(false);
              }}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
                mode === 'login'
                  ? 'bg-[#008BF8] text-white'
                  : 'text-[#4B628A] hover:text-[#0B3278]'
              }`}
            >
              Iniciar sesión
            </button>
          </div>

          {mode === 'register' && registerStep === 1 ? (
            /* REGISTER STEP 1: Name & Business Rubro */
            <form onSubmit={handleNextRegisterStep} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-[#0B3278]">
                    Paso 1: Tu nombre y tu negocio
                  </h2>
                  <p className="text-xs text-[#4B628A] mt-0.5">
                    Cuéntanos quién eres y a qué rubro se dedica tu emprendimiento.
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-[#008BF8] whitespace-nowrap shrink-0">
                  1 / 2
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Tu nombre *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    placeholder="Ej. Rosa Quispe"
                    className="w-full h-10 px-3 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Nombre de tu negocio *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={negocio}
                    onChange={(e) => setNegocio(e.target.value)}
                    placeholder="Ej. Flores y Detalles Rosa"
                    className="w-full h-10 px-3 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Rubro del negocio *
                  </label>
                  <select
                    value={tipoEmprendimiento}
                    onChange={(e) =>
                      setTipoEmprendimiento(
                        e.target.value as EmprendimientoTipo
                      )
                    }
                    className="w-full h-10 px-2.5 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                  >
                    {RUBROS.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Distrito o ciudad
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={ciudad}
                    onChange={(e) => setCiudad(e.target.value)}
                    placeholder="Ej. San Juan de Lurigancho"
                    className="w-full h-10 px-3 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                  />
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 bg-[#008BF8] hover:bg-[#0074D4] text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <span>Siguiente: Crear tu cuenta</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : mode === 'register' && registerStep === 2 ? (
            /* REGISTER STEP 2: Create User/Email & Password */
            <form onSubmit={handleUsernamePasswordSubmit} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-[#0B3278]">
                    Paso 2: Crea tu cuenta
                  </h2>
                  <p className="text-xs text-[#4B628A] mt-0.5">
                    Usa un nombre de usuario (sin correo) o tu correo electrónico y una contraseña.
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-[#008BF8] whitespace-nowrap shrink-0">
                  2 / 2
                </span>
              </div>

              <div className="px-3 py-2 rounded-xl bg-[#EEF4FC] border border-[#D5E4FA] flex items-center justify-between gap-2 text-xs">
                <span className="text-[#0B3278] font-medium truncate">
                  {nombre} · {negocio} ({selectedRubroLabel})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRegisterStep(1);
                    setError(null);
                    setProviderDisabled(false);
                  }}
                  className="text-[#008BF8] hover:text-[#0B3278] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3 h-3" />
                  Editar
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Usuario o correo *
                  </label>
                  <div className="relative">
                    <UserIcon className="w-3.5 h-3.5 text-[#6D85AD] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      maxLength={80}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Ej. rosa_flores o tucorreo@gmail.com"
                      className="w-full h-10 pl-8 pr-3 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Contraseña *
                  </label>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-[#6D85AD] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full h-10 pl-8 pr-9 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={
                        showPassword ? 'Ocultar contraseña' : 'Ver contraseña'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6D85AD] hover:text-[#0B3278]"
                    >
                      {showPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed"
                >
                  {error}
                </p>
              )}

              {providerDisabled && (
                <div className="text-xs text-[#0B3278] bg-[#EEF4FC] border border-[#99C7FB] rounded-xl p-3 space-y-2 leading-relaxed">
                  <p className="font-semibold">
                    Activa el ingreso con contraseña en 1 paso (solo la primera vez):
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-[#2A426E]">
                    <li>
                      Abre{' '}
                      <a
                        href={FIREBASE_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#008BF8] underline inline-flex items-center gap-1"
                      >
                        <span>Firebase Authentication → Sign-in method</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                    <li>
                      Haz clic en <strong>Correo electrónico/contraseña</strong>, activa el primer interruptor (<strong>Habilitar</strong>) y pulsa <strong>Guardar</strong>.
                    </li>
                    <li>
                      Vuelve aquí e intenta de nuevo (o entra con Google abajo mientras tanto).
                    </li>
                  </ol>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 bg-[#008BF8] hover:bg-[#0074D4] text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <UserPlus className="w-4 h-4" />
                <span>
                  {loading ? 'Creando tu cuenta…' : 'Registrarme con contraseña'}
                </span>
              </button>
            </form>
          ) : (
            /* LOGIN MODE */
            <form onSubmit={handleUsernamePasswordSubmit} className="space-y-3.5">
              <div>
                <h2 className="text-lg font-semibold text-[#0B3278]">
                  Entra con tu contraseña
                </h2>
                <p className="text-xs text-[#4B628A] mt-0.5">
                  Si ya te registraste, escribe tu correo electrónico o usuario y tu contraseña.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#2A426E] mb-1">
                    Correo o Usuario *
                  </label>
                  <div className="relative">
                    <UserIcon className="w-3.5 h-3.5 text-[#6D85AD] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      maxLength={80}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Ej. tucorreo@gmail.com o rosa_flores"
                      className="w-full h-10 pl-8 pr-3 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-[#2A426E]">
                      Contraseña *
                    </label>
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      disabled={loading}
                      className="text-[11px] font-medium text-[#008BF8] hover:underline"
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  </div>
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-[#6D85AD] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Tu contraseña"
                      className="w-full h-10 pl-8 pr-9 text-xs bg-[#F7FAFF] border border-[#CFE0F8] rounded-xl focus:outline-none focus:border-[#008BF8] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={
                        showPassword ? 'Ocultar contraseña' : 'Ver contraseña'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6D85AD] hover:text-[#0B3278]"
                    >
                      {showPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {infoMessage && (
                <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 leading-relaxed">
                  {infoMessage}
                </p>
              )}

              {error && (
                <p
                  role="alert"
                  className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 leading-relaxed"
                >
                  {error}
                </p>
              )}

              {providerDisabled && (
                <div className="text-xs text-[#0B3278] bg-[#EEF4FC] border border-[#99C7FB] rounded-xl p-3 space-y-2 leading-relaxed">
                  <p className="font-semibold">
                    Activa el ingreso con contraseña en 1 paso (solo la primera vez):
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-[#2A426E]">
                    <li>
                      Abre{' '}
                      <a
                        href={FIREBASE_PROVIDERS_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#008BF8] underline inline-flex items-center gap-1"
                      >
                        <span>Firebase Authentication → Sign-in method</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                    <li>
                      Haz clic en <strong>Correo electrónico/contraseña</strong>, activa el primer interruptor (<strong>Habilitar</strong>) y pulsa <strong>Guardar</strong>.
                    </li>
                    <li>
                      Vuelve aquí e inicia sesión con tu correo y contraseña.
                    </li>
                  </ol>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 bg-[#008BF8] hover:bg-[#0074D4] text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Lock className="w-4 h-4" />
                <span>{loading ? 'Ingresando…' : 'Entrar con mi contraseña'}</span>
              </button>
            </form>
          )}

          {/* Google Option */}
          <div className="my-4 flex items-center gap-3">
            <div className="flex-1 h-px bg-[#E3ECF9]" />
            <span className="text-[11px] font-medium text-[#4B628A]">
              {mode === 'register'
                ? 'Registro con usuario o con Google'
                : 'O entra con Google'}
            </span>
            <div className="flex-1 h-px bg-[#E3ECF9]" />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleAuth}
            className="w-full h-11 px-4 bg-[#F7FAFF] hover:bg-[#EAF2FE] text-[#0B3278] border border-[#CFE0F8] hover:border-[#008BF8] text-xs sm:text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.17 7.21 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.03 14.04c-.25-.74-.39-1.53-.39-2.34s.14-1.6.39-2.34V6.22H1.03C.37 7.53 0 9.01 0 11.7s.37 4.17 1.03 5.48l4-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.83 1.03 6.22l4 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
              />
            </svg>
            <span>
              {mode === 'login'
                ? 'Continuar con Google'
                : 'Registrarme con Google'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
