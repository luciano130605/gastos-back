export const CATEGORIES = {
  pasajes: { label: "Pasajes", icon: "M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" },
  alojamiento: { label: "Alojamiento", icon: "M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6" },
  comida: { label: "Comida", icon: "M4 11h16M6 11V7a6 6 0 0 1 12 0v4M5 11l1.5 8h11L19 11" },
  transporte: { label: "Transporte", icon: "M5 17h14M6 17l1.5-8h9L18 17M8 20h.01M16 20h.01" },
  paseos: { label: "Paseos", icon: "M3 20l6-10 4 6 3-4 5 8z" },
  compras: { label: "Compras", icon: "M6 7h12l-1 13H7zM9 7a3 3 0 0 1 6 0" },
  otros: { label: "Otros", icon: "M12 5v14M5 12h14" },
} as const;

export type CategoryKey = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as CategoryKey[];
export const isCategory = (k: string): k is CategoryKey => k in CATEGORIES;
