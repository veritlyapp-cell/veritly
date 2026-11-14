// Vista previa de un CV en Word: mammoth lo convierte a HTML y se muestra en la
// pagina del reclutador. Ese HTML sale de un archivo que sube un candidato (no es
// de confianza): sin limpiarlo, un Word preparado podia meter un link con
// "javascript:" u otro contenido activo y ejecutarlo con la sesion del reclutador.
// Solo se dejan las etiquetas de formato que genera mammoth.

const ALLOWED_TAGS = [
    'p', 'br', 'hr', 'div', 'span', 'blockquote',
    'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li',
    'table', 'thead', 'tbody', 'tr', 'td', 'th',
    'a', 'img',
];
const ALLOWED_ATTR = ['href', 'src', 'alt', 'colspan', 'rowspan'];
// Links web, correo y telefono; imagenes incrustadas (mammoth las deja como data:image)
const ALLOWED_URI = /^(?:https?:|mailto:|tel:|data:image\/(?:png|jpe?g|gif|webp);base64,)/i;

export function sanitizeWordHtmlWith(purify: any, html: string): string {
    purify.addHook('afterSanitizeAttributes', (node: any) => {
        // Los links se abren en otra pestaña y sin acceso a esta
        if (node.tagName === 'A' && node.hasAttribute('href')) {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener noreferrer nofollow');
        }
    });
    try {
        return purify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOWED_URI_REGEXP: ALLOWED_URI, ALLOW_DATA_ATTR: false });
    } finally {
        purify.removeHook('afterSanitizeAttributes');
    }
}

// Solo web (usa el DOM del navegador)
export async function sanitizeWordHtml(html: string): Promise<string> {
    const DOMPurify = (await import('dompurify')).default;
    return sanitizeWordHtmlWith(DOMPurify, html);
}
