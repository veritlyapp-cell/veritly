// ── BORRADOR PARA REVISION LEGAL ─────────────────────────────────────────────
// Texto que el candidato acepta al postular. Se guarda la VERSION aceptada en
// cada postulacion (netlify/functions/submit-application.ts), asi se puede probar
// que texto acepto cada candidato. Para cambiar el texto: agregar una version
// nueva y apuntar CONSENT_VERSION a ella. Nunca editar ni borrar las anteriores.
// Sin imports de React Native: lo usan la app y las funciones del servidor.

export const CONSENT_VERSIONS: Record<string, string> = {
    '2026-12-v1':
        'Autorizo que la empresa o reclutador que publica esta vacante (responsable) y Veritly, de Relié Labs LLC, como proveedor tecnológico (encargado), traten mis datos personales para este proceso de selección, también en servidores fuera de mi país. Autorizo además que Veritly use datos sin mi identificación para estadísticas del mercado laboral.',
};

export const CONSENT_VERSION = '2026-12-v1';
export const CONSENT_TEXT = CONSENT_VERSIONS[CONSENT_VERSION];

// Aviso junto al consentimiento y donde el candidato analiza su CV
export const AI_NOTICE =
    'Tu CV puede ser procesado con herramientas automatizadas y de inteligencia artificial como apoyo a la selección, y puede alojarse en servidores fuera de tu país. La decisión final de contratación la toma una persona.';
