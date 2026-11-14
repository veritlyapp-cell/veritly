/**
 * _aiGuard.ts — Protege las funciones que llaman a Gemini con la clave de Veritly.
 * Prefijo _ para que Netlify NO lo exponga como endpoint.
 *
 * Antes cualquiera, sin sesion, podia usar gemini-proxy con cualquier modelo (el
 * mas caro incluido) y la factura llegaba a Veritly. Ahora:
 * - exige una sesion de Firebase (la anonima sirve: los candidatos postulan asi);
 * - solo acepta los modelos que usa la app;
 * - cuenta el uso por usuario y por dia en "ai_usage" (solo el Admin SDK la toca):
 *   una llamada con un archivo grande o con el modelo caro cuenta como varias;
 * - limita los tokens de salida que se pueden pedir.
 *
 * El tope real de gasto sigue siendo una alerta/cuota de presupuesto en Google Cloud.
 */
import { getAuth } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './_firebaseAdmin';

// Mismos modelos que utils/gemini.ts y utils/gemini-company.ts (el smoke test
// avisa si el codigo usa uno que no esta aqui)
export const ALLOWED_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.1-pro-preview',
];
const PRO_MODEL = 'gemini-3.1-pro-preview';

// Unidades por dia y usuario (una llamada normal = 1). Un candidato anonimo
// necesita muy pocas; un reclutador puede analizar cientos de CVs al dia.
const DAILY_UNITS = { anonymous: 60, user: 3000 };
// El modelo caro solo es el ultimo recurso de la app: pocas llamadas al dia
const DAILY_PRO_CALLS = { anonymous: 5, user: 40 };
const MAX_OUTPUT_TOKENS = 32768;
const BYTES_PER_EXTRA_UNIT = 400_000;

export type AiCaller = { uid: string; anonymous: boolean };

export async function authenticateAiCaller(idToken: unknown): Promise<AiCaller | null> {
    if (typeof idToken !== 'string' || !idToken) return null;
    try {
        const decoded = await getAuth().verifyIdToken(idToken);
        return { uid: decoded.uid, anonymous: decoded.firebase?.sign_in_provider === 'anonymous' };
    } catch {
        return null;
    }
}

export function aiUnits(model: string, bodyBytes: number): number {
    const base = 1 + Math.floor(bodyBytes / BYTES_PER_EXTRA_UNIT);
    return model === PRO_MODEL ? base * 6 : base;
}

// Suma el uso del dia; false si ya no le queda. Dos pasos (leer y sumar) sin
// transaccion: con llamadas en paralelo puede pasarse por unas pocas unidades.
export async function consumeAiUnits(caller: AiCaller, units: number, isPro: boolean): Promise<boolean> {
    const kind = caller.anonymous ? 'anonymous' : 'user';
    const day = new Date().toISOString().slice(0, 10);
    const ref = adminDb.collection('ai_usage').doc(`${caller.uid}_${day}`);
    const used = (await ref.get()).data() || {};
    if ((used.units || 0) + units > DAILY_UNITS[kind]) return false;
    if (isPro && (used.proCalls || 0) + 1 > DAILY_PRO_CALLS[kind]) return false;
    await ref.set({
        uid: caller.uid,
        day,
        anonymous: caller.anonymous,
        units: FieldValue.increment(units),
        calls: FieldValue.increment(1),
        ...(isPro && { proCalls: FieldValue.increment(1) }),
        updatedAt: new Date().toISOString(),
    }, { merge: true });
    return true;
}

// Solo lo que la app envia: sin herramientas, ajustes de seguridad ni otros campos
export function safeGenerationConfig(input: any) {
    const cfg: Record<string, number> = {};
    const t = Number(input?.temperature);
    if (Number.isFinite(t)) cfg.temperature = Math.min(Math.max(t, 0), 2);
    const m = Number(input?.maxOutputTokens);
    if (Number.isFinite(m) && m > 0) cfg.maxOutputTokens = Math.min(Math.floor(m), MAX_OUTPUT_TOKENS);
    return cfg;
}
