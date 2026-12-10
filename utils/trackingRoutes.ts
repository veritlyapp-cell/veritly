// Donde pueden ejecutarse Meta Pixel, Google Analytics y Clarity. Es una lista
// de lo PERMITIDO: la landing comercial y el registro/panel del reclutador.
// Todo lo demas (vacantes, postulacion, perfil y CV del candidato, paginas de
// empleos, y cualquier ruta nueva) queda sin rastreadores, igual que todo el
// dominio corto vjobs.app. Sin imports, para poder probarlo solo.

const ALLOWED_PATH = /^\/(landing\/?)?$|^\/empresa(\/.*)?$/;
const SHORT_DOMAIN = /(^|\.)vjobs\.app$/i;

export function isTrackingAllowedUrl(hostname: string, pathname: string): boolean {
    if (SHORT_DOMAIN.test(hostname)) return false;
    return ALLOWED_PATH.test(pathname || '/');
}
