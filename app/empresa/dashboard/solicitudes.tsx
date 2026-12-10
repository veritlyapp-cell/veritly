import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Platform, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { callData } from '../../../utils/dataDeletion';

// Solicitudes de datos personales (pagina /datos) y limpieza. Solo admin de
// Veritly: el servidor (data-requests.ts) lo vuelve a comprobar.
const TYPES: Record<string, string> = {
    eliminar: 'Eliminar sus datos',
    consultar: 'Saber qué datos hay',
    corregir: 'Corregir datos',
    revocar: 'Retirar autorización',
};

const say = (msg: string) => { if (Platform.OS === 'web') window.alert(msg); };
const ask = (msg: string) => (Platform.OS === 'web' ? window.confirm(msg) : false);

export default function DataRequestsScreen() {
    const [requests, setRequests] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');

    const load = async () => {
        try {
            setRequests((await callData('data-requests', { action: 'list' })).requests);
        } catch (e: any) {
            say(e.message);
        } finally {
            setLoading(false);
        }
    };
    useFocusEffect(useCallback(() => { load(); }, []));

    const run = async (key: string, task: () => Promise<void>) => {
        if (busy) return;
        setBusy(key);
        try { await task(); } catch (e: any) { say(e.message); } finally { setBusy(''); }
    };

    const describe = (p: any) =>
        `${p.applications.length} postulación(es)${p.applications.length ? ':\n' + p.applications.map((a: any) => `• ${a.job}${a.company ? ` — ${a.company}` : ''}`).join('\n') : ''}\n` +
        `Cuenta de acceso: ${p.hasAccount ? 'sí' : 'no'}${p.isRecruiter ? '\nOJO: también es cuenta de reclutador; esa cuenta NO se borra.' : ''}`;

    const preview = (r: any) => run(r.id, async () => say(describe(await callData('data-requests', { action: 'preview', email: r.email }))));

    const remove = (r: any) => run(r.id, async () => {
        const p = await callData('data-requests', { action: 'preview', email: r.email });
        if (!ask(`Verifica que la solicitud venga realmente de ${r.email}.\n\nSe borrará de forma definitiva:\n${describe(p)}\n\nTambién su CV, análisis y perfil. ¿Continuar?`)) return;
        let result;
        do { result = await callData('data-requests', { action: 'delete_person', email: r.email }); } while (!result.done);
        await callData('data-requests', { action: 'resolve', requestId: r.id, note: 'Datos eliminados' });
        say(`Listo. Registros borrados: ${result.report.registros}. Archivos borrados: ${result.report.archivosBorrados}.\nAvisa a ${r.email} y, si corresponde, a la empresa.`);
        await load();
    });

    const resolve = (r: any) => run(r.id, async () => {
        if (!ask(`¿Marcar como atendida la solicitud de ${r.email}?`)) return;
        await callData('data-requests', { action: 'resolve', requestId: r.id });
        await load();
    });

    const anonymize = () => run('market', async () => {
        let total = 0, result;
        do { result = await callData('data-requests', { action: 'anonymize_market' }); total += result.anonymized; } while (result.remaining > 0);
        say(`Filas de estadísticas anonimizadas: ${total}.`);
    });

    const cleanOrphans = () => run('orphans', async () => {
        const found = await callData('data-requests', { action: 'orphans' });
        if (!found.candidatos && !found.archivos) return say('No hay restos de borrados antiguos.');
        if (!ask(`Restos de borrados antiguos:\n• ${found.candidatos} candidatos de vacantes ya eliminadas\n• ${found.archivos} archivos de CV sin dueño\n\n¿Borrarlos de forma definitiva?`)) return;
        let result;
        do { result = await callData('data-requests', { action: 'orphans', apply: true }); } while (!result.done);
        say(`Listo. Registros: ${result.report.registros}. Archivos: ${result.report.archivosBorrados}.`);
    });

    const Button = ({ label, onPress, danger }: { label: string; onPress: () => void; danger?: boolean }) => (
        <TouchableOpacity style={[styles.button, danger && styles.danger]} onPress={onPress} disabled={!!busy}>
            <Text style={[styles.buttonText, danger && { color: '#DC2626' }]}>{label}</Text>
        </TouchableOpacity>
    );

    return (
        <SafeAreaView style={styles.container}>
            <ScrollView contentContainerStyle={styles.content}>
                <Text style={styles.hint}>
                    Las solicitudes llegan desde veritlyapp.com/datos. Responde dentro del plazo legal (en Colombia: consultas 10 días hábiles, reclamos 15).
                </Text>
                {loading ? <ActivityIndicator color="#4F46E5" style={{ margin: 30 }} /> : requests.length === 0 ? (
                    <Text style={styles.empty}>No hay solicitudes.</Text>
                ) : requests.map((r) => (
                    <View key={r.id} style={[styles.card, r.status !== 'pendiente' && { opacity: 0.6 }]}>
                        <Text style={styles.type}>{TYPES[r.type] || r.type} · {r.status}</Text>
                        <Text style={styles.name}>{r.fullName} — {r.email}</Text>
                        <Text style={styles.meta}>{r.createdAt ? new Date(r.createdAt).toLocaleDateString('es') : ''}{r.country ? ` · ${r.country}` : ''}</Text>
                        {!!r.message && <Text style={styles.message}>{r.message}</Text>}
                        {r.status === 'pendiente' && (
                            <View style={styles.actions}>
                                {busy === r.id && <ActivityIndicator color="#4F46E5" />}
                                <Button label="Ver qué hay" onPress={() => preview(r)} />
                                <Button label="Marcar atendida" onPress={() => resolve(r)} />
                                <Button label="Borrar sus datos" danger onPress={() => remove(r)} />
                            </View>
                        )}
                    </View>
                ))}

                <Text style={styles.section}>Mantenimiento (una sola vez)</Text>
                <View style={styles.actions}>
                    {(busy === 'market' || busy === 'orphans') && <ActivityIndicator color="#4F46E5" />}
                    <Button label="Anonimizar estadísticas antiguas" onPress={anonymize} />
                    <Button label="Revisar restos de borrados antiguos" onPress={cleanOrphans} />
                </View>
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#F9FAFB' },
    content: { padding: 20 },
    hint: { fontSize: 13, color: '#6B7280', marginBottom: 14, lineHeight: 19 },
    empty: { color: '#6B7280', textAlign: 'center', marginVertical: 30 },
    card: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#E5E7EB', padding: 16, marginBottom: 12, gap: 4 },
    type: { fontSize: 12, fontWeight: '700', color: '#4F46E5', textTransform: 'uppercase' },
    name: { fontSize: 15, fontWeight: '700', color: '#111827' },
    meta: { fontSize: 12, color: '#6B7280' },
    message: { fontSize: 13, color: '#374151', marginTop: 4 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10, alignItems: 'center' },
    button: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
    danger: { borderColor: '#FCA5A5' },
    buttonText: { fontSize: 13, fontWeight: '600', color: '#374151' },
    section: { fontSize: 14, fontWeight: '700', color: '#111827', marginTop: 24 },
});
