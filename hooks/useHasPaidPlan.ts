import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { auth, db } from '../config/firebase';
import { getEffectiveMembership } from '../services/auth-service';

const FREE = ['beta_free', 'beta free', 'freemium', 'beta'];

// true si la empresa tiene un plan de pago vigente (para los miembros del equipo,
// el de su empresa). null mientras se averigua.
export function useHasPaidPlan(): boolean | null {
    const [paid, setPaid] = useState<boolean | null>(null);
    useEffect(() => {
        if (!auth.currentUser) return;
        if (auth.currentUser.email === 'oscar@veritlyapp.com') { setPaid(true); return; }
        (async () => {
            try {
                const { companyId } = await getEffectiveMembership(auth.currentUser!.uid);
                const company = await getDoc(doc(db, 'users_empresas', companyId));
                const subscription = company.data()?.subscription;
                const plan = String(subscription?.planId || subscription?.plan || '').toLowerCase();
                setPaid(!!plan && !FREE.includes(plan) && subscription?.status !== 'expired');
            } catch (e) {
                console.warn('No se pudo verificar el plan:', e);
                setPaid(false);
            }
        })();
    }, []);
    return paid;
}
