import type { KallpaDatabase } from '../src/types/kallpa.ts';
import { round2 } from './financeMath.ts';

export type MoodState = 'bien' | 'cansada' | 'agotada' | 'no_menciona';

export function buildRespiroSuggestion(
  horasTrabajo: number,
  horasCuidado: number,
  animo: MoodState,
  weeklyNetProfit: number
): string | null {
  const totalCarga = round2(horasTrabajo + horasCuidado);
  if (animo === 'agotada' || animo === 'cansada' || totalCarga >= 10) {
    if (weeklyNetProfit >= 80) {
      return (
        '🌿 Respiro: Hoy sumaste mucha carga de trabajo y hogar. Tus ventas semanales (S/ ' +
        weeklyNetProfit.toFixed(2) +
        ') te permiten tomar un bloque de descanso mañana sin afectar tu meta.'
      );
    }
    return '🌿 Respiro: Llevas una jornada exigente. Date 20 minutos de pausa hoy y prioriza solo los productos con mejor ganancia por hora.';
  }
  return null;
}

export function scheduleRestBlockInWeek(
  db: KallpaDatabase,
  preferTomorrow: boolean
): { dia: string } {
  const targetDayIndex = preferTomorrow ? 4 : 3;
  const dayObj = db.semana[targetDayIndex] ?? db.semana[db.semana.length - 1];
  dayObj.bloques.tarde = 'descanso';
  dayObj.bloques.noche = 'descanso';
  return { dia: dayObj.dia };
}

export function countRestHoursInWeek(db: KallpaDatabase): number {
  const descansoBlocks = db.semana.reduce((count, day) => {
    let c = 0;
    if (day.bloques.manana === 'descanso') c += 1;
    if (day.bloques.tarde === 'descanso') c += 1;
    if (day.bloques.noche === 'descanso') c += 1;
    return count + c;
  }, 0);
  return round2(descansoBlocks * 1.5);
}

export function evaluateFormalRoute(weeklySales: number): {
  mensualProyectado: number;
  regimen: string;
} {
  const mensualProyectado = round2(Math.max(0, weeklySales) * 4);
  const regimen =
    mensualProyectado <= 5000
      ? 'Nuevo RUS Categoría 1 (cuota S/ 20 al mes si vendes hasta S/ 5,000)'
      : mensualProyectado <= 8000
        ? 'Nuevo RUS Categoría 2 (cuota S/ 50 al mes hasta S/ 8,000)'
        : 'Régimen Especial (RER) o MYPE Tributario';

  return { mensualProyectado, regimen };
}
