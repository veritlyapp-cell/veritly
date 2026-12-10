/**
 * _deleteData.ts — Borrado real de datos de candidatos (Admin SDK).
 * Prefijo _ para que Netlify NO lo exponga como endpoint.
 *
 * "Eliminar candidato" antes borraba solo el registro: el CV seguia en Storage
 * (y su link seguia abriendo), igual que el CV en base64 y la fila de mercado.
 *
 * Regla para el archivo del CV:
 * - si otra postulacion lo usa, se conserva (es parte de ese otro proceso);
 * - si el candidato lo guardo en su perfil, se mueve a su carpeta personal y se
 *   borra el de la empresa (el link que tenia la empresa deja de abrir);
 * - si el archivo es el CV propio del candidato (su carpeta o la de otra
 *   empresa), la empresa no puede borrarlo: se elimina cuando el pide la baja;
 * - en cualquier otro caso se borra.
 */
import { randomUUID } from 'crypto';
import { FieldPath, FieldValue, DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { adminDb } from './_firebaseAdmin';

export const BUCKET = 'vinku-3a3af.firebasestorage.app';
const bucket = () => getStorage().bucket(BUCKET);

export type DeletionReport = {
    registros: number;
    archivosBorrados: number;
    archivosMovidosAlPerfil: number;
    archivosConservados: number;
};
export const emptyReport = (): DeletionReport => ({ registros: 0, archivosBorrados: 0, archivosMovidosAlPerfil: 0, archivosConservados: 0 });

// ─── Archivos ────────────────────────────────────────────────────────────────
// Ruta dentro del bucket a partir de la URL de descarga (null si no es nuestra)
export function storagePath(url: unknown): string | null {
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return null;
    try {
        const u = new URL(url);
        const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST; // solo en pruebas locales
        if (u.hostname !== 'firebasestorage.googleapis.com' && u.host !== emulator) return null;
        const prefix = `/v0/b/${BUCKET}/o/`;
        if (!u.pathname.startsWith(prefix)) return null;
        return decodeURIComponent(u.pathname.slice(prefix.length)) || null;
    } catch {
        return null;
    }
}

export function filePathsOf(candidate: any): string[] {
    const paths = [candidate?.originalFileUrl, candidate?.cvUrl, candidate?.cv_url].map(storagePath);
    return [...new Set(paths.filter((p): p is string => !!p))];
}

const downloadUrl = (path: string, token: string) => {
    const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    const base = emulator ? `http://${emulator}` : 'https://firebasestorage.googleapis.com';
    return `${base}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
};

async function removeFile(path: string): Promise<boolean> {
    const file = bucket().file(path);
    const [exists] = await file.exists();
    if (exists) await file.delete();
    return exists;
}

// ─── Referencias desde el perfil del propio candidato ────────────────────────
type ProfileRef = { ref: DocumentReference; segments: string[] };

function walk(value: any, segments: string[], out: { segments: string[]; path: string }[]) {
    if (typeof value === 'string') {
        const path = storagePath(value);
        if (path) out.push({ segments, path });
    } else if (value && typeof value === 'object' && !Array.isArray(value) && value.constructor?.name === 'Object') {
        for (const [k, v] of Object.entries(value)) walk(v, [...segments, k], out);
    }
}

export async function profileFileRefs(uid: string): Promise<Map<string, ProfileRef[]>> {
    const result = new Map<string, ProfileRef[]>();
    for (const collection of ['users_candidatos', 'users']) {
        const snap = await adminDb.collection(collection).doc(uid).get();
        if (!snap.exists) continue;
        const found: { segments: string[]; path: string }[] = [];
        walk(snap.data(), [], found);
        for (const f of found) {
            result.set(f.path, [...(result.get(f.path) || []), { ref: snap.ref, segments: f.segments }]);
        }
    }
    return result;
}

async function moveToProfile(path: string, uid: string, refs: ProfileRef[]) {
    const dest = `candidates_cvs/${uid}/guardado_${path.split('/').pop()}`;
    const source = bucket().file(path);
    const [exists] = await source.exists();
    if (!exists) return false;
    const token = randomUUID();
    await source.copy(bucket().file(dest));
    await bucket().file(dest).setMetadata({ metadata: { firebaseStorageDownloadTokens: token } });
    const url = downloadUrl(dest, token);
    for (const r of refs) await r.ref.update(new FieldPath(...r.segments), url);
    await source.delete();
    return true;
}

// ─── Quien mas usa cada archivo ──────────────────────────────────────────────
// ruta -> postulaciones (ruta del documento) que la referencian
export type FileUsage = Map<string, Set<string>>;

export function addUsage(usage: FileUsage, docs: DocumentSnapshot[]) {
    for (const d of docs) {
        for (const path of filePathsOf(d.data())) {
            if (!usage.has(path)) usage.set(path, new Set());
            usage.get(path)!.add(d.ref.path);
        }
    }
}

export async function companyUsage(companyId: string, jobId?: string): Promise<FileUsage> {
    const usage: FileUsage = new Map();
    if (companyId) addUsage(usage, (await adminDb.collectionGroup('candidates').where('companyId', '==', companyId).get()).docs);
    // Candidatos cargados a mano pueden no tener companyId
    if (jobId) addUsage(usage, (await adminDb.collection('jobs').doc(jobId).collection('candidates').get()).docs);
    return usage;
}

// ─── Una postulacion ─────────────────────────────────────────────────────────
// fullPerson: baja pedida por el candidato (se borra todo, sin conservar copia)
export async function deleteApplication(
    snap: DocumentSnapshot,
    opts: { companyId: string; usage: FileUsage; fullPerson?: boolean },
    report: DeletionReport,
) {
    const data: any = snap.data() || {};
    const jobRef = snap.ref.parent.parent!;
    const jobId = jobRef.id;
    const uid: string | null = typeof data.userId === 'string' ? data.userId : null;

    // El mismo candidato en otras empresas tambien puede usar el archivo
    if (uid) addUsage(opts.usage, (await adminDb.collectionGroup('candidates').where('userId', '==', uid).get()).docs);
    const profile = uid ? await profileFileRefs(uid) : new Map<string, ProfileRef[]>();

    for (const path of filePathsOf(data)) {
        const others = [...(opts.usage.get(path) || [])].filter((p) => p !== snap.ref.path);
        const ownedByCompany = path.startsWith(`cvs/${opts.companyId}/`) || path.startsWith('cvs/anon/');
        const ownedByPerson = path.startsWith('cvs/') || (!!uid && path.startsWith(`candidates_cvs/${uid}/`));

        if (others.length > 0) {
            report.archivosConservados++;
        } else if (opts.fullPerson && ownedByPerson) {
            if (await removeFile(path)) report.archivosBorrados++;
        } else if (!ownedByCompany) {
            report.archivosConservados++;
        } else if (uid && profile.has(path)) {
            if (await moveToProfile(path, uid, profile.get(path)!)) report.archivosMovidosAlPerfil++;
        } else if (await removeFile(path)) {
            report.archivosBorrados++;
        }
    }

    // CV en base64 guardado aparte
    const privateDocs = await snap.ref.collection('private').listDocuments();
    for (const d of privateDocs) await d.delete();

    // Fila de mercado de versiones anteriores (llevaba el uid en el id)
    await adminDb.collection('market_applications').doc(`${jobId}_${snap.id}`).delete();

    // La prueba del consentimiento se conserva (no tiene datos personales)
    const consents = await adminDb.collection('consents').where('applicationId', '==', snap.ref.path).get();
    for (const c of consents.docs) await c.ref.update({ deletedAt: new Date().toISOString() });

    // Analisis de IA guardado en la cuenta del candidato sobre esta vacante
    if (uid) {
        const candidateRef = adminDb.collection('users_candidatos').doc(uid);
        if ((await candidateRef.get()).data()?.lastMatches?.[jobId] !== undefined) {
            await candidateRef.update(new FieldPath('lastMatches', jobId), FieldValue.delete());
        }
        const userRef = adminDb.collection('users').doc(uid);
        const history = (await userRef.get()).data()?.history;
        if (Array.isArray(history)) {
            const kept = history.filter((h: any) => !JSON.stringify(h || {}).includes(jobId));
            if (kept.length !== history.length) await userRef.update({ history: kept });
        }
    }

    await snap.ref.delete();
    report.registros++;
    // Ya no cuenta como "otra postulacion que usa el archivo" para las siguientes
    // del mismo lote (ej. baja completa con un CV usado en dos vacantes)
    for (const uses of opts.usage.values()) uses.delete(snap.ref.path);

    if (data.source === 'external_link') {
        await jobRef.update({ applicantsCount: FieldValue.increment(-1) }).catch(() => { /* la vacante ya no existe */ });
    }
}
