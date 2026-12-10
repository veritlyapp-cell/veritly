import { Handler } from '@netlify/functions';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { adminDb } from './_firebaseAdmin';
import { getCorsHeaders, checkRateLimit } from './_security';
import { verifyIdToken } from './_verifyAuth';
import { sendEmail } from './_sendEmail';
import { BUCKET, FileUsage, addUsage, deleteApplication, emptyReport, filePathsOf, profileFileRefs, storagePath } from './_deleteData';

// Solicitudes de titulares de datos (baja, consulta, correccion) y su gestion.
// - create: publico (pagina /datos). Guarda la solicitud y avisa al admin.
// - el resto: solo el admin de Veritly (pantalla "Solicitudes de datos").
const ADMIN_EMAIL = 'oscar@veritlyapp.com';
const EMAIL_RE = /^[^\s@<>,;]{1,64}@[^\s@<>,;]{1,255}$/;
const TYPES: Record<string, string> = {
    eliminar: 'Eliminar mis datos',
    consultar: 'Saber qué datos tienen de mí',
    corregir: 'Corregir mis datos',
    revocar: 'Retirar mi autorización',
};
const BUDGET_MS = 7000;
const str = (v: any, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Todo lo que hay de una persona, buscado por su correo
async function findPerson(email: string) {
    let uid: string | null = null;
    try { uid = (await getAuth().getUserByEmail(email)).uid; } catch { /* sin cuenta */ }

    const docs = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    const byEmail = await adminDb.collectionGroup('candidates').where('email', '==', email).get();
    byEmail.docs.forEach((d) => docs.set(d.ref.path, d));
    if (uid) {
        const byUid = await adminDb.collectionGroup('candidates').where('userId', '==', uid).get();
        byUid.docs.forEach((d) => docs.set(d.ref.path, d));
    }
    const applications = [...docs.values()].filter((d) => d.ref.parent.parent?.parent.id === 'jobs');
    const isRecruiter = !!uid && (await adminDb.collection('users_empresas').doc(uid).get()).exists;
    return { uid, applications, isRecruiter };
}

async function deletePerson(email: string) {
    const started = Date.now();
    const { uid, applications, isRecruiter } = await findPerson(email);
    const report = emptyReport();

    const usage: FileUsage = new Map();
    addUsage(usage, applications);
    for (const snap of applications) {
        if (Date.now() - started > BUDGET_MS) return { done: false, report, isRecruiter };
        const jobSnap = await snap.ref.parent.parent!.get();
        await deleteApplication(snap, { companyId: jobSnap.data()?.companyId || snap.data().companyId || '', usage, fullPerson: true }, report);
    }

    if (uid) {
        // Cuenta de candidato: archivos de su perfil y su carpeta, documentos y sesion.
        // Si ademas es una cuenta de reclutador, esa cuenta no se toca.
        const bucket = getStorage().bucket(BUCKET);
        for (const path of (await profileFileRefs(uid)).keys()) {
            if (!/^(cvs|candidates_cvs)\//.test(path)) continue;
            const file = bucket.file(path);
            if ((await file.exists())[0]) { await file.delete(); report.archivosBorrados++; }
        }
        const [own] = await bucket.getFiles({ prefix: `candidates_cvs/${uid}/` });
        for (const file of own) { await file.delete(); report.archivosBorrados++; }

        await adminDb.collection('users_candidatos').doc(uid).delete();
        if (!isRecruiter) {
            await adminDb.collection('users').doc(uid).delete();
            await adminDb.collection('user_credits').doc(uid).delete();
            const usageDocs = await adminDb.collection('ai_usage').where('uid', '==', uid).get();
            for (const d of usageDocs.docs) await d.ref.delete();
            await getAuth().deleteUser(uid).catch(() => {});
        }
    }
    return { done: true, report, isRecruiter };
}

// Filas de mercado antiguas (con vacante, empresa y uid en el id) -> anonimas
async function anonymizeMarket() {
    const snap = await adminDb.collection('market_applications').get();
    const old = snap.docs.filter((d) => d.data().jobId !== undefined || d.data().companyId !== undefined);
    for (const d of old.slice(0, 150)) {
        const { jobId, companyId, appliedAt, ...rest } = d.data();
        const day = appliedAt?.toDate ? appliedAt.toDate().toISOString().slice(0, 10) : null;
        const batch = adminDb.batch();
        batch.set(adminDb.collection('market_applications').doc(), { ...rest, appliedDay: day });
        batch.delete(d.ref);
        await batch.commit();
    }
    return { anonymized: Math.min(old.length, 150), remaining: Math.max(old.length - 150, 0) };
}

// Restos de borrados antiguos: candidatos de vacantes que ya no existen y
// archivos de CV que nadie referencia (subidos hace mas de un dia)
async function orphans(apply: boolean) {
    const all = await adminDb.collectionGroup('candidates').get();
    const jobs = new Set((await adminDb.collection('jobs').get()).docs.map((d) => d.id));
    const orphanDocs = all.docs.filter((d) => d.ref.parent.parent?.parent.id === 'jobs' && !jobs.has(d.ref.parent.parent.id));

    const referenced = new Set<string>();
    all.docs.forEach((d) => filePathsOf(d.data()).forEach((p) => referenced.add(p)));
    for (const collection of ['users_candidatos', 'users']) {
        const docs = await adminDb.collection(collection).get();
        docs.docs.forEach((d) => {
            JSON.stringify(d.data()).match(/https?:\/\/[^"\\]+/g)?.forEach((url) => {
                const p = storagePath(url);
                if (p) referenced.add(p);
            });
        });
    }
    const [files] = await getStorage().bucket(BUCKET).getFiles({ prefix: 'cvs/' });
    const dayAgo = Date.now() - 86_400_000;
    const orphanFiles = files.filter((f) => !referenced.has(f.name) && new Date(f.metadata.timeCreated || 0).getTime() < dayAgo);

    if (!apply) return { candidatos: orphanDocs.length, archivos: orphanFiles.length };

    const started = Date.now();
    const report = emptyReport();
    const usage: FileUsage = new Map();
    addUsage(usage, all.docs);
    for (const snap of orphanDocs) {
        if (Date.now() - started > BUDGET_MS) return { candidatos: orphanDocs.length, archivos: orphanFiles.length, done: false, report };
        await deleteApplication(snap, { companyId: snap.data().companyId || '', usage }, report);
    }
    for (const file of orphanFiles) {
        if (Date.now() - started > BUDGET_MS) return { candidatos: orphanDocs.length, archivos: orphanFiles.length, done: false, report };
        await file.delete();
        report.archivosBorrados++;
    }
    return { candidatos: orphanDocs.length, archivos: orphanFiles.length, done: true, report };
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
        const body = JSON.parse(event.body || '{}');

        if (body.action === 'create') {
            const email = str(body.email, 200).toLowerCase();
            const fullName = str(body.fullName, 120);
            const type = str(body.type, 20);
            if (!EMAIL_RE.test(email) || !fullName || !TYPES[type]) {
                return reply(400, { error: 'Completa tu nombre, un correo válido y el tipo de solicitud.' });
            }
            // Una solicitud pendiente del mismo tipo por correo
            const previous = await adminDb.collection('data_requests').where('email', '==', email).get();
            if (!previous.docs.some((d) => d.data().status === 'pendiente' && d.data().type === type)) {
                await adminDb.collection('data_requests').add({
                    email, fullName, type,
                    country: str(body.country, 60),
                    message: str(body.message, 1000),
                    status: 'pendiente',
                    createdAt: FieldValue.serverTimestamp(),
                });
                await sendEmail({
                    to: ADMIN_EMAIL,
                    subject: `Solicitud de datos personales: ${TYPES[type]}`,
                    html: `<p>${escapeHtml(fullName)} (${escapeHtml(email)}) pidió: <b>${escapeHtml(TYPES[type])}</b>.</p><p>Revísala en el panel, en "Solicitudes de datos". Los plazos legales corren desde hoy.</p>`,
                }).catch((e: any) => console.error('data-requests: no se pudo avisar por correo', e?.message));
            }
            return reply(200, { ok: true });
        }

        const verified = await verifyIdToken(body.idToken);
        if (!verified) return reply(401, { error: 'Sesión inválida. Vuelve a iniciar sesión.' });
        if (verified.email !== ADMIN_EMAIL) return reply(403, { error: 'No autorizado' });

        if (body.action === 'list') {
            const snap = await adminDb.collection('data_requests').orderBy('createdAt', 'desc').limit(100).get();
            return reply(200, {
                requests: snap.docs.map((d) => {
                    const r = d.data();
                    return { id: d.id, ...r, createdAt: r.createdAt?.toDate?.().toISOString() || null };
                }),
            });
        }

        const email = str(body.email, 200).toLowerCase();
        if (body.action === 'preview') {
            if (!EMAIL_RE.test(email)) return reply(400, { error: 'Correo inválido' });
            const { uid, applications, isRecruiter } = await findPerson(email);
            const detail = await Promise.all(applications.map(async (d) => {
                const job = (await d.ref.parent.parent!.get()).data();
                const company = job?.companyId ? (await adminDb.collection('users_empresas').doc(job.companyId).get()).data() : null;
                return { job: job?.jobTitle || '(vacante eliminada)', company: company?.company?.name || company?.nombreComercial || '' };
            }));
            return reply(200, { hasAccount: !!uid, isRecruiter, applications: detail });
        }

        if (body.action === 'delete_person') {
            if (!EMAIL_RE.test(email) || email === ADMIN_EMAIL) return reply(400, { error: 'Correo inválido' });
            return reply(200, await deletePerson(email));
        }

        if (body.action === 'resolve') {
            const id = str(body.requestId, 128);
            if (!/^[A-Za-z0-9_-]+$/.test(id)) return reply(400, { error: 'Solicitud inválida' });
            await adminDb.collection('data_requests').doc(id).update({ status: 'atendida', note: str(body.note, 500), resolvedAt: new Date().toISOString() });
            return reply(200, { ok: true });
        }

        if (body.action === 'anonymize_market') return reply(200, await anonymizeMarket());
        if (body.action === 'orphans') return reply(200, await orphans(body.apply === true));

        return reply(400, { error: 'Acción no reconocida' });
    } catch (e: any) {
        console.error('❌ Error en data-requests.ts:', e);
        return reply(500, { error: 'No se pudo completar. Intenta de nuevo.' });
    }
};
