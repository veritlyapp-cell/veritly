import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { Check } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Alert, Platform, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View, ActivityIndicator } from 'react-native';
import { auth, db } from '../../../config/firebase';
import { doc, getDoc, collection, getDocs } from 'firebase/firestore';
import { getEffectiveCompanyId } from '../../../services/auth-service';
import { useLocalPricing } from '../../../utils/localPricing';

export default function PricingScreen() {
    const router = useRouter();

    const [loading, setLoading] = useState(false);
    const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'annual'>('monthly');
    // Precios en la moneda del visitante (ver utils/localPricing.ts)
    const { formatPrice, locationReady } = useLocalPricing();
    const [systemPlans, setSystemPlans] = useState<any[]>([]);
    const [currentPlanName, setCurrentPlanName] = useState<string | null>(null);
    const [currentPlanId, setCurrentPlanId] = useState<string | null>(null);
    // Renovacion / fin del plan pagado (manage-subscription.ts). null = sin datos
    // (ej. miembro del equipo, que no puede cambiar el plan)
    const [subStatus, setSubStatus] = useState<{ isPaidPlan: boolean; perpetual: boolean; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null>(null);
    const [changingPlan, setChangingPlan] = useState(false);

    const callManageSubscription = async (action: string) => {
        const companyId = await getEffectiveCompanyId(auth.currentUser!.uid);
        const idToken = await auth.currentUser!.getIdToken();
        const res = await fetch('/.netlify/functions/manage-subscription', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, idToken, companyId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudo completar la acción');
        return data;
    };

    const loadSubscriptionStatus = async () => {
        if (!auth.currentUser) return;
        try {
            const data = await callManageSubscription('status');
            setSubStatus(data);
            if (data.planId) setCurrentPlanId(data.planId);
            if (data.plan) setCurrentPlanName(data.plan);
        } catch {
            setSubStatus(null);
        }
    };

    useEffect(() => { loadSubscriptionStatus(); }, []);

    const formatDate = (iso: string | null) =>
        iso ? new Date(iso).toLocaleDateString('es-PE', { day: 'numeric', month: 'long', year: 'numeric' }) : '';

    const confirmAction = (message: string) =>
        Platform.OS === 'web' ? window.confirm(message) : true;

    const handleDowngradeToFree = async () => {
        if (!subStatus?.isPaidPlan) return;
        const planLabel = currentPlanName || 'actual';
        const message = subStatus.perpetual
            ? `Tu plan ${planLabel} no tiene vencimiento. Si cambias a Freemium, el cambio es inmediato y tendrás los límites del plan gratuito.\n\n¿Cambiar a Freemium ahora?`
            : `Tu plan ${planLabel} seguirá activo hasta el ${formatDate(subStatus.currentPeriodEnd) || 'final del periodo pagado'}. Después pasarás a Freemium y no se te volverá a cobrar.\n\n¿Confirmas el cambio?`;
        if (!confirmAction(message)) return;
        setChangingPlan(true);
        try {
            const result = await callManageSubscription('downgrade_to_free');
            alert(result.immediate
                ? 'Listo: ya estás en el plan Freemium.'
                : `Listo: tu plan sigue activo hasta el ${formatDate(result.currentPeriodEnd)}. Después pasarás a Freemium.`);
            await loadSubscriptionStatus();
        } catch (e: any) {
            alert(`Error: ${e.message}`);
        } finally {
            setChangingPlan(false);
        }
    };

    const handleResume = async () => {
        setChangingPlan(true);
        try {
            await callManageSubscription('resume');
            alert('Listo: tu plan se seguirá renovando normalmente.');
            await loadSubscriptionStatus();
        } catch (e: any) {
            alert(`Error: ${e.message}`);
        } finally {
            setChangingPlan(false);
        }
    };

    // Cargar el plan actual de la empresa (vive en Firestore, no en el
    // usuario de Firebase Auth)
    useEffect(() => {
        const loadCurrentPlan = async () => {
            if (!auth.currentUser) return;
            try {
                const companyId = await getEffectiveCompanyId(auth.currentUser.uid);
                const snap = await getDoc(doc(db, 'users_empresas', companyId));
                if (snap.exists()) {
                    setCurrentPlanName(snap.data().subscription?.plan || null);
                    setCurrentPlanId(snap.data().subscription?.planId || null);
                }
            } catch (e) {
                console.error("Error cargando plan actual:", e);
            }
        };
        loadCurrentPlan();
    }, []);

    useEffect(() => {
        // Fetch System Plans from config_plans
        const fetchPlans = async () => {
            try {
                const querySnapshot = await getDocs(collection(db, 'config_plans'));
                const plansData = querySnapshot.docs
                    .map(doc => ({ id: doc.id, ...doc.data() } as any))
                    .filter((plan: any) => !plan.isHidden);
                // Sort by price or something? Let's sort by priceMonthly
                plansData.sort((a, b) => (a.priceMonthly || 0) - (b.priceMonthly || 0));
                setSystemPlans(plansData);
            } catch (error) {
                console.error("Error fetching system plans:", error);
            }
        };
        fetchPlans();
    }, []);

    // Si Stripe redirige de vuelta con ?checkout=success, el webhook ya activó
    // el plan en el backend; solo avisamos y refrescamos.
    useEffect(() => {
        if (Platform.OS !== 'web' || typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        if (params.get('checkout') === 'success') {
            alert('¡Pago recibido! Tu plan se activará en unos segundos.');
            router.replace('/empresa/dashboard');
        } else if (params.get('checkout') === 'cancelled') {
            alert('Pago cancelado. Puedes intentarlo de nuevo cuando quieras.');
        }
    }, []);

    const handleSubscribe = async (planName: string, priceInSoles: number, planId: string) => {
        if (!auth.currentUser) {
            return Alert.alert("Inicia Sesión", "Debes estar logueado para contratar un plan.");
        }

        if (Platform.OS !== 'web') {
            return Alert.alert("Próximamente", "Inicia sesión desde tu PC para contratar planes.");
        }

        // Plan gratuito: bajar desde un plan pagado (no pasa por Stripe Checkout)
        if (planName === 'Freemium' || priceInSoles === 0) return handleDowngradeToFree();

        // Ya paga un plan por Stripe: se cambia esa misma suscripcion (no se crea
        // otra). El plan cambia ahora; el precio nuevo se cobra en la renovacion.
        if (subStatus?.isPaidPlan && !subStatus.perpetual) {
            const renewal = formatDate(subStatus.currentPeriodEnd);
            const message = `Cambiar de ${currentPlanName || 'tu plan'} a ${planName}\n\nEl cambio es inmediato. No se te cobra nada hoy: desde tu próxima renovación${renewal ? ` (${renewal})` : ''} se cobrará ${planName} en lugar de tu plan actual.`;
            if (!confirmAction(message)) return;
            setChangingPlan(true);
            try {
                const companyId = await getEffectiveCompanyId(auth.currentUser.uid);
                const idToken = await auth.currentUser.getIdToken();
                const res = await fetch('/.netlify/functions/manage-subscription', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'change_plan', idToken, companyId, planId, billingPeriod }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'No se pudo cambiar el plan');
                alert(`Listo: ya tienes el plan ${planName}.`);
                await loadSubscriptionStatus();
            } catch (e: any) {
                alert(`Error: ${e.message}`);
            } finally {
                setChangingPlan(false);
            }
            return;
        }

        setLoading(true);
        try {
            const companyId = await getEffectiveCompanyId(auth.currentUser.uid);
            const idToken = await auth.currentUser.getIdToken();
            const response = await fetch('/.netlify/functions/create-checkout-session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    planId,
                    billingPeriod,
                    userId: companyId,
                    idToken
                })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Error al iniciar el pago');

            // Redirección a la página de pago alojada por Stripe
            window.location.href = data.url;
        } catch (e: any) {
            setLoading(false);
            alert(`Error: ${e.message}`);
        }
    };

    return (
        <SafeAreaView style={styles.container}>
            <StatusBar barStyle="dark-content" backgroundColor="#F9FAFB" />
            
            <ScrollView contentContainerStyle={styles.scrollContent}>
                <View style={styles.header}>
                    <Text style={styles.title}>Planes y Créditos Veritly</Text>
                    <Text style={styles.subtitle}>
                        Potencia tu consultoría con inteligencia artificial. Elige el plan que mejor se adapte a tu flujo de trabajo.
                    </Text>
                           <View style={styles.toggleWrapper}>
                    <TouchableOpacity 
                        style={[styles.toggleOption, billingPeriod === 'monthly' && styles.toggleOptionActive]}
                        onPress={() => setBillingPeriod('monthly')}
                    >
                        <Text style={[styles.toggleOptionText, billingPeriod === 'monthly' && styles.toggleOptionTextActive]}>MENSUAL</Text>
                    </TouchableOpacity>
                    <TouchableOpacity 
                        style={[styles.toggleOption, billingPeriod === 'annual' && styles.toggleOptionActive]}
                        onPress={() => setBillingPeriod('annual')}
                    >
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                            <Text style={[styles.toggleOptionText, billingPeriod === 'annual' && styles.toggleOptionTextActive]}>ANUAL</Text>
                            <View style={styles.discountBadge}>
                                <Text style={styles.discountBadgeText}>AHORRA 15%</Text>
                            </View>
                        </View>
                    </TouchableOpacity>
                </View>
            </View>

            <View style={styles.cardsContainer}>
                {systemPlans.length === 0 && locationReady && (
                    <ActivityIndicator color="#4F46E5" />
                )}
                
                {systemPlans.map((plan) => {
                    const isBeta = plan.id === 'beta_free' || plan.name?.toLowerCase().includes('beta');
                    const isRecommended = plan.isRecommended;
                    const isComingSoon = plan.isComingSoon;
                    
                    const priceInSoles = billingPeriod === 'monthly' ? (plan.priceMonthly || 0) : (plan.priceAnnual || 0);
                    const isCurrentPlan = currentPlanId ? currentPlanId === plan.id : currentPlanName === plan.name;
                    const isFreeCard = (plan.priceMonthly || 0) === 0;
                    const freeChangeScheduled = isFreeCard && !!subStatus?.cancelAtPeriodEnd;

                    return (
                        <View key={plan.id} style={[styles.card, isRecommended && styles.cardPro, isBeta && { borderColor: '#10b981', borderWidth: 2 }, isComingSoon && { opacity: 0.8 }]}>
                            {isRecommended && !isComingSoon && (
                                <View style={styles.badgeProContainer}>
                                    <Text style={styles.badgeProText}>RECOMENDADO</Text>
                                </View>
                            )}
                            {isComingSoon && (
                                <View style={[styles.badgeProContainer, { backgroundColor: '#6B7280' }]}>
                                    <Text style={styles.badgeProText}>PRÓXIMAMENTE</Text>
                                </View>
                            )}

                            <Text style={[styles.planName, isRecommended && { color: '#4F46E5' }]}>{plan.name}</Text>
                            <View style={styles.priceRow}>
                                <Text style={styles.planPrice}>
                                    {formatPrice(priceInSoles)}
                                </Text>
                                <Text style={styles.planPriceUnit}>{billingPeriod === 'monthly' ? '/ mes' : '/ año'}</Text>
                            </View>
                            <Text style={styles.planDesc}>{isBeta ? 'Plan de lanzamiento para consultoras.' : `Plan para potenciar tu reclutamiento.`}</Text>
                            
                            <View style={[styles.divider, isRecommended && styles.dividerPro]} />
                            
                            <View style={styles.features}>
                                <FeatureItem text={`${plan.aiAnalysisLimit} Análisis de IA`} color="#4B5563" iconColor={isRecommended ? "#4F46E5" : (isBeta ? "#10b981" : "#64748b")} />
                                <FeatureItem text={`${plan.internalVacanciesLimit} Vacantes Activas`} color="#4B5563" iconColor={isRecommended ? "#4F46E5" : (isBeta ? "#10b981" : "#64748b")} />
                                <FeatureItem text={(plan.killerQuestionsLimit || 0) >= 999 ? 'Preguntas Filtro Ilimitadas' : `${plan.killerQuestionsLimit || 2} Preguntas Filtro avanzados`} color="#4B5563" iconColor={isRecommended ? "#4F46E5" : (isBeta ? "#10b981" : "#64748b")} />
                                
                                {plan.features && plan.features.length > 0 ? (
                                    plan.features.filter((f: string) => !f.includes("Análisis") && !f.includes("Vacantes") && !f.includes("Filtros Avanzados") && !f.includes("Preguntas Filtro")).map((feat: string) => (
                                        <FeatureItem key={feat} text={feat} color="#4B5563" iconColor={isRecommended ? "#4F46E5" : (isBeta ? "#10b981" : "#64748b")} />
                                    ))
                                ) : (
                                    isRecommended && <FeatureItem text="Exportación a Excel/PDF" color="#4B5563" iconColor="#4F46E5" />
                                )}
                            </View>
                            
                            {isCurrentPlan ? (
                                <View>
                                    <View style={[styles.buttonOutline, { backgroundColor: '#10b981', borderColor: '#10b981' }]}>
                                        <Text style={[styles.buttonOutlineText, { color: 'white' }]}>Tu Plan Actual</Text>
                                    </View>
                                    {/* Hasta cuando dura el plan pagado */}
                                    {subStatus?.isPaidPlan && (
                                        subStatus.perpetual ? (
                                            <Text style={styles.planNote}>Plan sin vencimiento.</Text>
                                        ) : subStatus.cancelAtPeriodEnd ? (
                                            <>
                                                <Text style={[styles.planNote, { color: '#B45309' }]}>
                                                    Activo hasta el {formatDate(subStatus.currentPeriodEnd)}. Después pasarás a Freemium.
                                                </Text>
                                                <TouchableOpacity onPress={handleResume} disabled={changingPlan}>
                                                    <Text style={styles.planLink}>Mantener mi plan</Text>
                                                </TouchableOpacity>
                                            </>
                                        ) : subStatus.currentPeriodEnd ? (
                                            <Text style={styles.planNote}>Se renueva el {formatDate(subStatus.currentPeriodEnd)}.</Text>
                                        ) : null
                                    )}
                                </View>
                            ) : freeChangeScheduled ? (
                                <View style={[styles.buttonOutline, { borderColor: '#F59E0B' }]}>
                                    <Text style={[styles.buttonOutlineText, { color: '#B45309' }]}>Cambio programado: {formatDate(subStatus?.currentPeriodEnd || null)}</Text>
                                </View>
                            ) : (
                                <TouchableOpacity 
                                    onPress={() => handleSubscribe(plan.name, priceInSoles, plan.id)}
                                    disabled={isComingSoon}
                                    style={{ opacity: isComingSoon ? 0.6 : 1 }}
                                >
                                    <View style={[styles.buttonPro, { backgroundColor: isComingSoon ? '#9CA3AF' : (isRecommended ? '#4F46E5' : '#111827') }]}>
                                        <Text style={styles.buttonProText}>{isComingSoon ? 'Próximamente' : (isFreeCard ? (subStatus?.isPaidPlan ? (changingPlan ? 'Cambiando...' : 'Cambiar a Freemium') : 'Empezar Gratis') : (subStatus?.isPaidPlan && !subStatus.perpetual ? 'Cambiar a este plan' : 'Contratar'))}</Text>
                                    </View>
                                </TouchableOpacity>
                            )}
                        </View>
                    );
                })}

                {/* ENTERPRISE CARD (Siempre presente al final) */}
                <View style={[styles.card, { backgroundColor: '#111827' }]}>
                    <Text style={[styles.planName, { color: '#FFFFFF' }]}>Enterprise</Text>
                    <Text style={[styles.planPrice, { color: '#FFFFFF' }]}>Personalizado</Text>
                    <Text style={[styles.planDesc, { color: '#9CA3AF' }]}>Soluciones a medida para grandes corporaciones.</Text>
                    <View style={styles.divider} />
                    <View style={styles.features}>
                        <FeatureItem text="Análisis Ilimitado" color="#FFFFFF" iconColor="#4F46E5" />
                        <FeatureItem text="API Privada" color="#FFFFFF" iconColor="#4F46E5" />
                        <FeatureItem text="Landing Page Personalizada" color="#FFFFFF" iconColor="#4F46E5" />
                        <FeatureItem text="Account Manager" color="#FFFFFF" iconColor="#4F46E5" />
                    </View>
                    <TouchableOpacity 
                        style={[styles.buttonOutline, { borderColor: '#4F46E5', backgroundColor: 'transparent' }]}
                        onPress={() => window.open('https://wa.me/51986731032', '_blank')}
                    >
                        <Text style={[styles.buttonOutlineText, { color: '#FFFFFF' }]}>Contactar Vendedor</Text>
                    </TouchableOpacity>
                </View>
            </View>
            </ScrollView>

            {loading && (
                <View style={styles.loadingOverlay}>
                    <ActivityIndicator size="large" color="#4F46E5" />
                    <Text style={styles.loadingText}>Procesando suscripción...</Text>
                </View>
            )}
        </SafeAreaView>
    );
}

const FeatureItem = ({ text, color = '#94a3b8', iconColor = '#64748b' }: { text: string, color?: string, iconColor?: string }) => (
    <View style={styles.featureItem}>
        <Check size={16} color={iconColor} style={styles.featureIcon} />
        <Text style={[styles.featureText, { color }]}>{text}</Text>
    </View>
);

const styles = StyleSheet.create({
    planNote: { color: '#6B7280', fontSize: 12, textAlign: 'center', marginTop: 8 },
    planLink: { color: '#4F46E5', fontSize: 13, fontWeight: '700', textAlign: 'center', marginTop: 6 },
    container: {
        flex: 1,
        backgroundColor: '#F9FAFB',
    },
    scrollContent: {
        padding: 24,
        paddingBottom: 48,
        alignItems: 'center',
    },
    header: {
        alignItems: 'center',
        marginBottom: 40,
        maxWidth: 600,
    },
    title: {
        fontSize: 32,
        fontWeight: '900',
        color: '#111827',
        marginBottom: 16,
        textAlign: 'center',
    },
    subtitle: {
        fontSize: 16,
        color: '#4B5563',
        textAlign: 'center',
        lineHeight: 24,
    },
    cardsContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 24,
        width: '100%',
        maxWidth: 1000,
    },
    card: {
        backgroundColor: '#FFFFFF',
        borderRadius: 20,
        padding: 24,
        width: '100%',
        maxWidth: 300,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.05,
        shadowRadius: 10,
        elevation: 2,
    },
    cardPro: {
        borderColor: '#4F46E5',
        borderWidth: 2,
        transform: Platform.OS === 'web' ? [{ scale: 1.05 }] : [],
        position: 'relative',
        shadowColor: '#4F46E5',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.1,
        shadowRadius: 20,
        elevation: 10,
    },
    badgeProContainer: {
        position: 'absolute',
        top: -12,
        alignSelf: 'center',
        backgroundColor: '#4F46E5',
        paddingHorizontal: 16,
        paddingVertical: 4,
        borderRadius: 20,
    },
    badgeProText: {
        color: '#FFFFFF',
        fontSize: 12,
        fontWeight: '900',
        letterSpacing: 1,
    },
    planName: {
        fontSize: 20,
        fontWeight: '800',
        color: '#111827',
        marginBottom: 8,
    },
    priceRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
        marginBottom: 8,
    },
    planPrice: {
        fontSize: 40,
        fontWeight: '900',
        color: '#111827',
    },
    planPriceUnit: {
        fontSize: 16,
        color: '#9CA3AF',
        marginLeft: 4,
    },
    planDesc: {
        fontSize: 14,
        color: '#4B5563',
        marginBottom: 20,
        lineHeight: 20,
        height: 40,
    },
    divider: {
        height: 1,
        backgroundColor: '#E5E7EB',
        marginBottom: 20,
    },
    dividerPro: {
        height: 1,
        backgroundColor: 'rgba(79, 70, 229, 0.1)',
        marginBottom: 20,
    },
    features: {
        marginBottom: 32,
        gap: 12,
        flex: 1,
    },
    featureItem: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    featureIcon: {
        marginRight: 12,
    },
    featureText: {
        flex: 1,
        fontSize: 14,
        lineHeight: 20,
    },
    buttonOutline: {
        paddingVertical: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: '#E5E7EB',
        alignItems: 'center',
    },
    buttonOutlineText: {
        color: '#4B5563',
        fontWeight: '700',
        fontSize: 16,
    },
    buttonPro: {
        paddingVertical: 14,
        borderRadius: 12,
        alignItems: 'center',
    },
    buttonProText: {
        color: 'white',
        fontWeight: '800',
        fontSize: 16,
    },
    loadingOverlay: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(255, 255, 255, 0.9)',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 100,
    },
    loadingText: {
        color: '#4F46E5',
        marginTop: 20,
        fontWeight: '700',
        fontSize: 16,
    },
    // Toggle Styles
    toggleWrapper: {
        flexDirection: 'row',
        backgroundColor: '#F3F4F6',
        borderRadius: 12,
        padding: 4,
        marginTop: 24,
        borderWidth: 1,
        borderColor: '#E5E7EB',
    },
    toggleOption: {
        paddingHorizontal: 24,
        paddingVertical: 10,
        borderRadius: 8,
    },
    toggleOptionActive: {
        backgroundColor: '#4F46E5',
    },
    toggleOptionText: {
        color: '#6B7280',
        fontWeight: '600',
        fontSize: 14,
    },
    toggleOptionTextActive: {
        color: 'white',
    },
    priceEquivalent: {
        fontSize: 12,
        color: '#6B7280',
        fontWeight: '700',
        marginBottom: 16,
        textTransform: 'uppercase',
    },
    discountBadge: {
        backgroundColor: '#10B981',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        marginLeft: 8,
    },
    discountBadgeText: {
        color: 'white',
        fontSize: 10,
        fontWeight: '900',
    },
});
