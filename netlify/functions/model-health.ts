import { Handler } from '@netlify/functions';
import { getCorsHeaders, checkRateLimit } from './_security';
import { ALLOWED_MODELS } from './_aiGuard';

// Estado de cada modelo de Gemini que usa la app, para la prueba de humo
// (scripts/smoke.mjs): detecta modelos dados de baja. Antes la prueba llamaba a
// gemini-proxy sin sesion; ahora el proxy la exige. No devuelve nada sensible
// (solo el codigo HTTP de cada modelo) y el costo esta acotado: una llamada
// minima por modelo, y el resultado correcto se recuerda 10 minutos.
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const CACHE_MS = 10 * 60 * 1000;
const cache: Record<string, { status: number; at: number }> = {};

async function check(model: string): Promise<number> {
    const hit = cache[model];
    if (hit && hit.status === 200 && Date.now() - hit.at < CACHE_MS) return 200;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Responde solo: OK' }] }], generationConfig: { maxOutputTokens: 16 } }),
    });
    cache[model] = { status: res.status, at: Date.now() };
    return res.status;
}

export const handler: Handler = async (event) => {
    const origin = event.headers.origin || event.headers.Origin || '';
    const headers = getCorsHeaders(origin);
    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
    if (event.httpMethod !== 'GET') return { statusCode: 405, headers, body: 'Method Not Allowed' };

    const clientIp = event.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
    if (!checkRateLimit(clientIp)) {
        return { statusCode: 429, headers, body: JSON.stringify({ error: 'Demasiadas solicitudes. Intenta en 1 minuto.' }) };
    }
    if (!GEMINI_API_KEY) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Falta GEMINI_API_KEY' }) };

    try {
        const entries = await Promise.all(ALLOWED_MODELS.map(async (m) => [m, await check(m)] as const));
        return { statusCode: 200, headers, body: JSON.stringify({ models: Object.fromEntries(entries) }) };
    } catch (e: any) {
        console.error('❌ Error en model-health.ts:', e);
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'No se pudo comprobar los modelos' }) };
    }
};
