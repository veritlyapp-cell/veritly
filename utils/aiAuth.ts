import { signInAnonymously } from 'firebase/auth';
import { auth } from '../config/firebase';

// Token de sesion para gemini-proxy (netlify/functions/_aiGuard.ts lo exige).
// Si quien usa la IA aun no tiene sesion (un candidato que recien llega) se abre
// una anonima, igual que ya se hace al postular. La promesa se comparte para
// que varias llamadas seguidas no creen varias sesiones.
let pendingAnonymousSignIn: Promise<unknown> | null = null;

export async function getAiToken(): Promise<string> {
    if (!auth.currentUser) {
        pendingAnonymousSignIn = pendingAnonymousSignIn || signInAnonymously(auth).finally(() => { pendingAnonymousSignIn = null; });
        await pendingAnonymousSignIn;
    }
    return auth.currentUser!.getIdToken();
}

// Errores del servidor que no se arreglan probando otro modelo
export class AiBlockedError extends Error {}
