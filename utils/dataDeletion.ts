import { auth } from '../config/firebase';
import { functionUrl } from './functionsBase';

// Cliente de data-deletion.ts y data-requests.ts. El borrado trabaja por tandas:
// se repite la llamada hasta que el servidor responde done.
export async function callData(fn: 'data-deletion' | 'data-requests', payload: Record<string, any>) {
    const idToken = await auth.currentUser?.getIdToken();
    const res = await fetch(functionUrl(fn), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, ...payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo completar la operación.');
    return data;
}

export async function deleteCandidates(jobId: string, candidateIds: string[]) {
    let pending = candidateIds;
    while (pending.length > 0) {
        const result = await callData('data-deletion', { action: 'delete_candidates', jobId, candidateIds: pending });
        pending = result.remaining || [];
    }
}

async function repeatUntilDone(payload: Record<string, any>) {
    for (let i = 0; i < 500; i++) {
        const result = await callData('data-deletion', payload);
        if (result.done) return;
    }
    throw new Error('El borrado no terminó. Intenta de nuevo.');
}

export const deleteJobWithData = (jobId: string) => repeatUntilDone({ action: 'delete_job', jobId });
export const deleteCompanyWithData = (companyId: string) => repeatUntilDone({ action: 'delete_company', companyId });
