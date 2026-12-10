import type { Lang } from "@/locales";
export type { BookingDto } from "@/server/services/booking.service";

export interface CatalogService {
  id: number;
  categoryId: number | null;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
  nameUk: string | null;
  description: string;
  descriptionRu: string;
  descriptionEn: string;
  descriptionUk: string;
  durationMin: number;
  price: number;
  active: boolean;
  sortOrder: number;
}
export interface CatalogCategory {
  id: number;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
  nameUk: string | null;
  sortOrder: number;
}
export interface CatalogMaster {
  id: number;
  name: string;
  bio: string;
  serviceIds: number[];
}
export interface Catalog {
  settings: {
    businessName: string;
    businessAddress: string;
    businessPhone: string;
    timezone: string;
    slotStepMin: number;
    maxAdvanceDays: number;
    cancelBeforeHours: number;
    confirmationMode: "auto" | "manual";
    maxActiveBookings: number;
    currency: string;
    defaultLanguage: Lang;
    activeLanguages: Lang[];
  };
  categories: CatalogCategory[];
  services: CatalogService[];
  masters: CatalogMaster[];
}
export interface SlotsResponse {
  durationMin: number;
  price: number;
  timezone: string;
  slots: { start: string; masterIds: number[] }[];
}
