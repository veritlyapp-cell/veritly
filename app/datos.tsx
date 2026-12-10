import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import React, { useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { callData } from '../utils/dataDeletion';

// Canal para que una persona pida la baja, consulta o correccion de sus datos
// (netlify/functions/data-requests.ts). No necesita cuenta.
// Textos: BORRADOR PARA REVISION LEGAL.
const TYPES = [
    { value: 'eliminar', label: 'Eliminar mis datos' },
    { value: 'consultar', label: 'Saber qué datos tienen de mí' },
    { value: 'corregir', label: 'Corregir mis datos' },
    { value: 'revocar', label: 'Retirar mi autorización' },
];

export default function DataRequestScreen() {
    const router = useRouter();
    const [type, setType] = useState('eliminar');
    const [fullName, setFullName] = useState('');
    const [email, setEmail] = useState('');
    const [country, setCountry] = useState('');
    const [message, setMessage] = useState('');
    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState('');

    const send = async () => {
        setError('');
        if (!fullName.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())) {
            setError('Escribe tu nombre y un correo válido.');
            return;
        }
        setSending(true);
        try {
            await callData('data-requests', { action: 'create', type, fullName, email, country, message });
            setSent(true);
        } catch (e: any) {
            setError(e.message);
        } finally {
            setSending(false);
        }
    };

    return (
        <SafeAreaView style={styles.container}>
            <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
            <ScrollView contentContainerStyle={styles.content}>
                <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.back}>
                    <ArrowLeft size={20} color="#4B5563" />
                    <Text style={styles.backText}>Volver</Text>
                </TouchableOpacity>
                <Text style={styles.title}>Tus datos personales</Text>

                {sent ? (
                    <Text style={styles.ok}>
                        Recibimos tu solicitud. Te responderemos al correo {email.trim()} dentro del plazo que fija la ley de tu país. Podemos pedirte datos para verificar tu identidad.
                    </Text>
                ) : (
                    <>
                        <Text style={styles.intro}>
                            Pide la baja, consulta o corrección de los datos que tenemos sobre ti, incluido tu CV. Usa el mismo correo con el que postulaste.
                        </Text>
                        <Text style={styles.label}>¿Qué necesitas?</Text>
                        <View style={styles.chips}>
                            {TYPES.map((t) => (
                                <TouchableOpacity key={t.value} style={[styles.chip, type === t.value && styles.chipActive]} onPress={() => setType(t.value)}>
                                    <Text style={[styles.chipText, type === t.value && styles.chipTextActive]}>{t.label}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                        <Text style={styles.label}>Nombre completo</Text>
                        <TextInput style={styles.input} value={fullName} onChangeText={setFullName} maxLength={120} />
                        <Text style={styles.label}>Correo</Text>
                        <TextInput style={styles.input} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" maxLength={200} />
                        <Text style={styles.label}>País</Text>
                        <TextInput style={styles.input} value={country} onChangeText={setCountry} maxLength={60} />
                        <Text style={styles.label}>Detalle (opcional)</Text>
                        <TextInput style={[styles.input, styles.area]} value={message} onChangeText={setMessage} multiline maxLength={1000} />
                        {!!error && <Text style={styles.error}>{error}</Text>}
                        <TouchableOpacity style={styles.button} onPress={send} disabled={sending}>
                            {sending ? <ActivityIndicator color="white" /> : <Text style={styles.buttonText}>Enviar solicitud</Text>}
                        </TouchableOpacity>
                        <Text style={styles.hint}>También puedes escribir a hola@veritlyapp.com.</Text>
                    </>
                )}
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#FFFFFF' },
    content: { padding: 20, maxWidth: 560, width: '100%', alignSelf: 'center' },
    back: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 16 },
    backText: { color: '#4B5563', fontSize: 14 },
    title: { fontSize: 24, fontWeight: '800', color: '#111827', marginBottom: 10 },
    intro: { fontSize: 14, color: '#4B5563', lineHeight: 21, marginBottom: 16 },
    label: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6, marginTop: 10 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: '#E5E7EB' },
    chipActive: { borderColor: '#4F46E5', backgroundColor: '#EEF2FF' },
    chipText: { fontSize: 13, color: '#4B5563' },
    chipTextActive: { color: '#4338CA', fontWeight: '700' },
    input: { backgroundColor: '#F9FAFB', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10, padding: 12, fontSize: 15, color: '#111827' },
    area: { minHeight: 90, textAlignVertical: 'top' },
    button: { backgroundColor: '#4F46E5', borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 18 },
    buttonText: { color: 'white', fontWeight: '700', fontSize: 15 },
    error: { color: '#DC2626', fontSize: 13, marginTop: 10 },
    hint: { fontSize: 12, color: '#6B7280', textAlign: 'center', marginTop: 12 },
    ok: { fontSize: 15, color: '#065F46', backgroundColor: '#ECFDF5', borderRadius: 12, padding: 16, lineHeight: 22 },
});
