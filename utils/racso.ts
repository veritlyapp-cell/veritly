import { Alert, Linking, Platform } from 'react-native';

// Racso es otra app del mismo grupo (Relié Labs LLC), no una parte de Veritly.
// Antes de salir se avisa. A Racso NO viaja ningun dato del candidato: el enlace
// solo lleva de donde viene el clic (utm), para medir cuantos llegan.
export const RACSO_NOTICE =
    'Racso es una app aparte y opcional, del mismo grupo que Veritly, con su propia política de privacidad. Veritly no le envía tu CV ni tus datos.';

export const racsoUrl = (context: string) =>
    `https://racso.app/ingreso?utm_source=veritly&utm_medium=${encodeURIComponent(context)}`;

// Muestra el aviso y abre Racso solo si la persona confirma. onGo registra el clic.
export function openRacso(context: string, onGo?: () => void) {
    const go = () => {
        // Primero abrir (dentro del clic, para que el navegador no lo bloquee)
        Linking.openURL(racsoUrl(context));
        onGo?.();
    };
    if (Platform.OS === 'web') {
        if (window.confirm(`${RACSO_NOTICE}\n\n¿Ir a Racso?`)) go();
        return;
    }
    Alert.alert('Vas a Racso', RACSO_NOTICE, [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Ir a Racso', onPress: go },
    ]);
}
