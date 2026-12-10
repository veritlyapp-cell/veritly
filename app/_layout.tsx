import { Stack, usePathname, useSegments } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { initGA } from '../utils/ga';
import { initFbPixel } from '../utils/fbPixel';
import { loadTrackers, stopTrackers } from '../utils/trackers';
import { isTrackingAllowedUrl } from '../utils/trackingRoutes';
import { getConsent } from '../utils/cookieConsent';
import CookieBanner from '../components/CookieBanner';
import Head from 'expo-router/head';
import { releaseHydrationGate } from '../utils/hydrationGate';

export default function RootLayout() {
  const [showCookieBanner, setShowCookieBanner] = useState(false);
  const pathname = usePathname();
  const segments = useSegments() as string[];
  // Inicio y perfil del candidato: carpeta (tabs)
  const inCandidateArea = segments[0] === '(tabs)';

  // Rastreadores: solo en la landing y en el registro/panel del reclutador
  // (utils/trackingRoutes.ts). En pantallas de candidato ni se cargan ni se
  // muestra el aviso de cookies, porque ahi no hay nada que aceptar.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (inCandidateArea || !isTrackingAllowedUrl(window.location.hostname, window.location.pathname)) {
      setShowCookieBanner(false);
      stopTrackers();
      return;
    }
    const consent = getConsent();
    if (consent === 'accepted') loadTrackers();
    else if (consent === null) setShowCookieBanner(true);
    // consent === 'rejected' -> no se cargan
  }, [pathname, inCandidateArea]);

  // La pestaña del navegador siempre dice "Veritly". React Navigation pone como
  // titulo el nombre de cada ruta (o la URL), y en el panel de empresa el titulo
  // de cada pantalla ya se usa para el encabezado visible, asi que se fija aca.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    releaseHydrationGate();
    const APP_TITLE = 'Veritly';
    document.title = APP_TITLE;
    const observer = new MutationObserver(() => {
      if (document.title !== APP_TITLE) document.title = APP_TITLE;
    });
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Sentry es monitoreo tecnico de errores, no publicidad/analitica de
    // terceros -- no depende del consentimiento de cookies. Se carga con import
    // dinamico para que sus ~900 KB no bloqueen la primera carga de la pagina.
    import('../utils/sentry')
      .then(({ initSentry }) => initSentry())
      .catch((e) => console.warn('No se pudo cargar Sentry:', e));

    // Apps nativas: no hay cookies de navegador, se mantiene el comportamiento previo.
    if (Platform.OS !== 'web') {
      initGA();
      initFbPixel();
    }
  }, []);

  return (
    <>
      {/* Titulo en el HTML pre-generado: sin esto la pestaña mostraba la URL
          hasta que cargaba la app */}
      <Head>
        <title>Veritly</title>
      </Head>
      <Stack screenOptions={{ headerShown: false }}>
        {/* MODO AUTOMÁTICO:
            Al no listar las pantallas una por una, Expo detectará
            automáticamente 'index.tsx' y la carpeta '(tabs)'.
            Esto evita errores de nombres viejos.
        */}
      </Stack>
      {showCookieBanner && <CookieBanner onResolved={() => setShowCookieBanner(false)} />}
    </>
  );
}