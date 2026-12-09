"use client";

import { create } from "zustand";
import type { Lang } from "@/locales";

interface AppState {
  lang: Lang;
  langLocked: boolean;
  setLang: (l: Lang, locked?: boolean) => void;
}
export const useAppStore = create<AppState>((set) => ({
  lang: "ru",
  langLocked: false,
  setLang: (lang, locked = false) => set((s) => (s.langLocked && !locked ? s : { lang, langLocked: locked || s.langLocked })),
}));

export interface PickedSlot {
  start: string;
  masterIds: number[];
}

interface BookingState {
  step: 1 | 2 | 3 | 4 | 5;
  serviceIds: number[];
  masterId: number | null;
  date: string | null;
  slot: PickedSlot | null;
  name: string;
  phone: string;
  comment: string;
  doneStatus: string | null;
  doneId: number | null;
  setStep: (s: BookingState["step"]) => void;
  toggleService: (id: number) => void;
  setMaster: (id: number | null) => void;
  setDate: (d: string | null) => void;
  setSlot: (s: PickedSlot | null) => void;
  setField: (k: "name" | "phone" | "comment", v: string) => void;
  finish: (id: number, status: string) => void;
  reset: () => void;
}

const initial = { step: 1 as const, serviceIds: [] as number[], masterId: null, date: null, slot: null, comment: "", doneStatus: null, doneId: null };

export const useBookingStore = create<BookingState>((set) => ({
  ...initial,
  name: "",
  phone: "",
  setStep: (step) => set({ step }),
  toggleService: (id) =>
    set((s) => ({
      serviceIds: s.serviceIds.includes(id) ? s.serviceIds.filter((x) => x !== id) : [...s.serviceIds, id],
      // changing services invalidates everything downstream
      masterId: null,
      date: null,
      slot: null,
    })),
  setMaster: (masterId) => set({ masterId, date: null, slot: null }),
  setDate: (date) => set({ date, slot: null }),
  setSlot: (slot) => set({ slot }),
  setField: (k, v) => set({ [k]: v } as Partial<BookingState>),
  finish: (doneId, doneStatus) => set({ step: 5, doneId, doneStatus }),
  reset: () => set({ ...initial }),
}));
