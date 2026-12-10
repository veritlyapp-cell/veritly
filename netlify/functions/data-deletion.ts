import { Handler } from '@netlify/functions';
import { adminDb } from './_firebaseAdmin';
import { getCorsHeaders, checkRateLimit } from './_security';
import { verifyIdToken } from './_verifyAuth';
import { companyUsage, deleteApplication, emptyReport } from './_deleteData';

// Borrado desde el panel: candidatos, vacante o empresa completa. Mismos
// permisos que firestore.rules (dueño de la cuenta o admin de equipo; la empresa
// completa, solo el admin de Veritly). Cada llamada trabaja unos segundos y
// devuelve lo que falta: el navegador la repite hasta terminar.
const ADMIN_EMAIL = 'oscar@veritlyapp.com';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const BUDGET_MS = 7000;

async function canDelete(uid: string, companyId: string): Promise<boolean> {
    if (uid === companyId) return true;
    const member = (await adminDb.collection('team_members').doc(uid).get()).data();
    return member?.companyId === companyId && member?.role === 'admin';
}

// Borra los candidatos dados hasta que se acaba el tiempo; devuelve los que faltan
async function deleteSome(jobId: string, companyId: string, ids: string[], report = emptyReport()) {
    const started = Date.now();
    const usage = await companyUsage(companyId, jobId);
    const candidates = adminDb.collection('jobs').doc(jobId).collection('candidates');
    let i = 0;
    for (; i < ids.length; i++) {
        if (i > 0 && Date.now() - started > BUDGET_MS) break;
        const snap = await candidates.doc(ids[i]).get();
        if (snap.exists) await deleteApplication(snap, { companyId, usage }, report);
    }
    return { report, remaining: ids.slice(i) };
}

async function deleteJob(jobId: string, companyId: string) {
    const jobRef = adminDb.collection('jobs').doc(jobId);
    const ids = (await jobRef.collection('candidates').listDocuments()).map((d) => d.id);
    const { report, remaining } = await deleteSome(jobId, companyId, ids);
    if (remaining.length > 0) return { report, done: false };

    const slugs = await adminDb.collection('job_slugs').where('jobId', '==', jobId).get();
    for (const s of slugs.docs) await s.ref.delete();
    await jobRef.delete();
    return { report, done: true };
}

export const handler: Handler = async (event) => {
    const origin = event.headers.origin || event.headers.Origin || '';
    const headers = getCorsHeaders(origin);
    const reply = (statusCode: number, body: any) => ({ statusCode, headers, body: JSON.stringify(body) });

    if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
    if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: 'Method Not Allowed' };

    const clientIp = event.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
    if (!checkRateLimit(clientIp)) return reply(429, { error: 'Demasiadas solicitudes. Intenta en 1 minuto.' });

    try {
        const { idToken, action, jobId, candidateIds, companyId: requestedCompany } = JSON.parse(event.body || '{}');
        const verified = await verifyIdToken(idToken);
        if (!verified) return reply(401, { error: 'Sesión inválida. Vuelve a iniciar sesión.' });
        const isAdmin = verified.email === ADMIN_EMAIL;

        if (action === 'delete_company') {
            if (!isAdmin) return reply(403, { error: 'No autorizado' });
            const companyId = String(requestedCompany || '');
            if (!ID_RE.test(companyId)) return reply(400, { error: 'Empresa inválida' });

            const jobs = await adminDb.collection('jobs').where('companyId', '==', companyId).get();
            if (jobs.size > 0) {
                const { report } = await deleteJob(jobs.docs[0].id, companyId);
                return reply(200, { done: false, report });
            }
            const members = await adminDb.collection('team_members').where('companyId', '==', companyId).get();
            for (const m of members.docs) await m.ref.delete();
            const slugs = await adminDb.collection('company_slugs').where('companyId', '==', companyId).get();
            for (const s of slugs.docs) await s.ref.delete();
            await adminDb.collection('users_empresas').doc(companyId).delete();
            await adminDb.collection('companies').doc(companyId).delete();
            return reply(200, { done: true, report: emptyReport() });
        }

        if (!ID_RE.test(String(jobId || ''))) return reply(400, { error: 'Vacante inválida' });
        const job = (await adminDb.collection('jobs').doc(jobId).get()).data();
        if (!job) return reply(404, { error: 'La vacante no existe.' });
        const companyId: string = job.companyId || '';
        if (!isAdmin && !(await canDelete(verified.uid, companyId))) {
            return reply(403, { error: 'No tienes permiso para eliminar en esta vacante.' });
        }

        if (action === 'delete_candidates') {
            if (!Array.isArray(candidateIds) || !candidateIds.every((c) => typeof c === 'string' && ID_RE.test(c))) {
                return reply(400, { error: 'Candidatos inválidos' });
            }
            const { report, remaining } = await deleteSome(jobId, companyId, candidateIds.slice(0, 500));
            return reply(200, { done: remaining.length === 0, remaining, report });
        }

        if (action === 'delete_job') {
            return reply(200, await deleteJob(jobId, companyId));
        }

        return reply(400, { error: 'Acción no reconocida' });
    } catch (e: any) {
        console.error('❌ Error en data-deletion.ts:', e);
        return reply(500, { error: 'No se pudo eliminar. Intenta de nuevo.' });
    }
};
