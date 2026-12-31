import { useMyCaps } from "@/store/masters";

/** 30 Dec: who may create, edit, close or delete an Enterprise training (Trainings > Enterprise trainings).
    A holder's Enterprise changes go live at once. The server checks the same switch. */
export const ENT_CAP = "fn:trainings.enterprise";
export const useEnterpriseHolder = (): boolean => (useMyCaps() as Set<string>).has(ENT_CAP);
