import { Platform } from 'react-native';
import { initClarity } from './clarity';
import { initFbPixel } from './fbPixel';
import { initGA } from './ga';
import { isTrackingAllowedUrl } from './trackingRoutes';

// Carga y bloqueo de los rastreadores en la web. Como la app navega sin recargar
// la pagina, no alcanza con no cargarlos: si ya estaban cargados (landing o
// panel) y se va a una pantalla de candidato, se navega recargando la pagina,
// para que ahi no exista ningun script de terceros.

const GA_DISABLE_KEY = 'ga-disable-G-D94XZ14J2S'; // interruptor oficial de GA
let loaded = false;
let guarded = false;

const allowedHere = () => isTrackingAllowedUrl(window.location.hostname, window.location.pathname);

const targetAllowed = (url: unknown) => {
    const u = new URL(String(url), window.location.href);
    return isTrackingAllowedUrl(u.hostname, u.pathname);
};

// Se instala ANTES de que carguen los scripts, para quedar por debajo de los
// que ellos mismos ponen sobre history
function installGuard() {
    if (guarded) return;
    guarded = true;
    for (const method of ['pushState', 'replaceState'] as const) {
        const original = window.history[method].bind(window.history);
        window.history[method] = (data: any, unused: string, url?: string | URL | null) => {
            if (url != null && !targetAllowed(url)) {
                disable();
                if (method === 'pushState') window.location.assign(String(url));
                else window.location.replace(String(url));
                return;
            }
            original(data, unused, url);
        };
    }
    // Boton atras/adelante hacia una pantalla de candidato
    window.addEventListener('popstate', () => {
        if (!allowedHere()) { disable(); window.location.reload(); }
    }, true);
}

function disable() {
    const w = window as any;
    w[GA_DISABLE_KEY] = true;
    w.fbq?.('consent', 'revoke');
    w.clarity?.('stop');
}

// Solo con el consentimiento de cookies ya aceptado
export function loadTrackers() {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !allowedHere()) return;
    if (loaded) { resumeTrackers(); return; }
    loaded = true;
    installGuard();
    initGA();
    initFbPixel();
    initClarity();
}

function resumeTrackers() {
    const w = window as any;
    if (!w[GA_DISABLE_KEY]) return;
    w[GA_DISABLE_KEY] = false;
    w.fbq?.('consent', 'grant');
    w.clarity?.('start');
}

// Pantalla sin rastreadores a la que se llego sin cambiar la URL (el inicio del
// candidato comparte "/" con la landing): se detienen sin recargar
export function stopTrackers() {
    if (loaded && typeof window !== 'undefined') disable();
}
