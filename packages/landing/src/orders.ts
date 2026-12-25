export type Filter = "all" | "late" | "ready";

/** Fictional sample data. Every name and amount is invented. */
export const ORDERS = [
  {
    id: "4182",
    name: "Mara Ellison",
    ship: "Monday",
    total: 184,
    status: "late",
    note: "Label not printed",
  },
  {
    id: "4185",
    name: "Theo Okafor",
    ship: "Today",
    total: 62.5,
    status: "ready",
    note: "Awaiting pickup",
  },
  {
    id: "4186",
    name: "Ines Caldera",
    ship: "Today",
    total: 248,
    status: "packing",
    note: "2 of 3 packed",
  },
  {
    id: "4179",
    name: "Jonah Whitlock",
    ship: "Yesterday",
    total: 96.4,
    status: "late",
    note: "Address check",
  },
  {
    id: "4188",
    name: "Priya Raman",
    ship: "Tomorrow",
    total: 131.75,
    status: "ready",
    note: "Boxed, labelled",
  },
] as const;

export const FILTERS: readonly (readonly [Filter, string])[] = [
  ["all", "All"],
  ["late", "Late"],
  ["ready", "Ready"],
];

export const pick = (filter: Filter) =>
  ORDERS.filter((o) => filter === "all" || o.status === filter);
