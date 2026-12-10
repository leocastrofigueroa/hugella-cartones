export type Cycle = { fecha_inicio: string; fecha_vencimiento: string };

export type OpeningBalance = {
  id: string;
  fecha_inicio: string;
  fecha_vencimiento: string;
  saldo_inicial: string;
  motivo: string;
  actor_id: string;
  fecha_registro: string;
};

export type LateIncorporation = {
  id: string;
  fecha_inicio: string;
  fecha_vencimiento: string;
  tarjeta: string;
  fecha_creacion_periodo: string;
  importe_obligaciones: string;
  motivo: string;
  fecha_registro: string;
};
export type Coverage = Cycle & {
  resultado_antes_distribucion: string; excedente_declarado: string | null;
  diferencia_pendiente: string | null; distribucion_imputada: string; saldo_final: string;
  estado_cierre: "SIN_DECLARACION" | "PENDIENTE_CONCILIACION" | "PENDIENTE_REVISION";
};
export type Declaration = Cycle & { id: string; excedente_declarado: string | null; evidencia: string; version: string };
export type Assignment = { honorario_retiro_id: string; ciclo_id: string | null; motivo: string; version: string };
export type Honorario = { id: string; fecha: string; persona: string; importe: string; estado: "VALIDO" | "ANULADO" };
export type History = { key: string; tipo: string; entidad: string; anterior: string; nuevo: string; actor: string; fecha: string; motivo: string };
export type Audit = { declarations: Declaration[]; assignments: Assignment[]; history: History[] };
export type PreparationData = Audit & { cycles: Cycle[]; coverage: Coverage[] | null; coverageError: string | null; honorarios: Honorario[]; lateIncorporations: LateIncorporation[]; openingBalances: OpeningBalance[] };
export type ActionResult = { ok: true } | { ok: false; message: string; uncertain?: boolean; reload?: boolean };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("Respuesta incompleta de las dependencias de preparación.");
  return value;
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Respuesta incompatible de preparación.");
  return value as Record<string, unknown>;
}
export function list(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error("Falta una dependencia de preparación.");
  return value.map(record);
}
export function version(value: unknown) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("Versión no representable; recargá los datos.");
  const result = String(value);
  if (!/^\d{1,19}$/.test(result) || BigInt(result) > BigInt("9223372036854775806")) throw new Error("Versión inválida.");
  return result;
}
export function decimal(value: unknown): string {
  // Un número JSON grande puede haber perdido centavos antes de llegar al cliente.
  if (typeof value === "number" && (!Number.isFinite(value) || Math.abs(value) > 1e12))
    throw new Error("El importe requiere transporte decimal como texto para conservar su precisión.");
  const s = String(value);
  if (!/^-?\d{1,14}(\.\d{1,2})?$/.test(s)) throw new Error("Importe inválido o fuera de precisión.");
  const [whole, fraction = ""] = s.split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}
export function formatMoney(value: string | null) {
  if (value === null) return "Sin declarar";
  const normalized = decimal(value);
  const negative = normalized.startsWith("-");
  const [whole, fraction] = normalized.replace(/^-/, "").split(".");
  return `${negative ? "−" : ""}$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction}`;
}
export function dateLabel(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}
export const cycleKey = (c: Cycle) => `${c.fecha_inicio}/${c.fecha_vencimiento}`;
export const cycleLabel = (c: Cycle) => `${dateLabel(c.fecha_inicio)} → ${dateLabel(c.fecha_vencimiento)}`;
export function normalizeCycle(row: Record<string, unknown>): Cycle {
  const start = text(row.fecha_inicio), end = text(row.fecha_vencimiento);
  if (!validDate(start) || !validDate(end) || start > end) throw new Error("Límites financieros inválidos.");
  return { fecha_inicio: start, fecha_vencimiento: end };
}
export function normalizeCoverage(raw: unknown): Coverage[] {
  return list(raw).map(r => {
    const state = text(r.estado_cierre);
    if (!["SIN_DECLARACION", "PENDIENTE_CONCILIACION", "PENDIENTE_REVISION"].includes(state)) throw new Error("Estado de preparación desconocido.");
    return { ...normalizeCycle(r), resultado_antes_distribucion: decimal(r.resultado_antes_distribucion),
      excedente_declarado: r.excedente_declarado === null ? null : decimal(r.excedente_declarado),
      diferencia_pendiente: r.diferencia_pendiente === null ? null : decimal(r.diferencia_pendiente),
      distribucion_imputada: decimal(r.distribucion_imputada), saldo_final: decimal(r.saldo_final),
      estado_cierre: state as Coverage["estado_cierre"] };
  });
}
export function normalizeAudit(raw: unknown): Audit {
  const a = record(raw);
  const declarations = list(a.declaraciones_vigentes).map(r => ({ ...normalizeCycle(r), id: text(r.id),
    excedente_declarado: r.excedente_declarado === null ? null : decimal(r.excedente_declarado), evidencia: text(r.evidencia), version: version(r.version) }));
  const assignments = list(a.imputaciones_vigentes).map(r => ({ honorario_retiro_id: text(r.honorario_retiro_id),
    ciclo_id: r.ciclo_id === null ? null : text(r.ciclo_id), motivo: text(r.motivo), version: version(r.version) }));
  const label = (id: unknown) => {
    if (id === null) return "Por fecha real / sin declaración";
    const cycle = declarations.find(d => d.id === id);
    if (!cycle) throw new Error("El historial referencia un ciclo faltante.");
    return cycleLabel(cycle);
  };
  const history: History[] = [];
  for (const r of list(a.declaraciones)) history.push({ key: `d:${text(r.id)}`, tipo: "Declaración original", entidad: label(r.id), anterior: "Sin declaración", nuevo: formatMoney(decimal(r.excedente_declarado)), actor: text(r.actor_id), fecha: text(r.created_at), motivo: text(r.evidencia) });
  for (const r of list(a.imputaciones)) history.push({ key: `i:${text(r.honorario_retiro_id)}`, tipo: "Imputación original", entidad: text(r.honorario_retiro_id), anterior: "Por fecha real", nuevo: label(r.ciclo_id), actor: text(r.actor_id), fecha: text(r.created_at), motivo: text(r.motivo) });
  for (const r of list(a.rectificaciones_declaraciones)) history.push({ key: text(r.operacion_id), tipo: "Rectificación de declaración", entidad: label(r.ciclo_id), anterior: `${formatMoney(r.excedente_anterior === null ? null : decimal(r.excedente_anterior))} · ${text(r.evidencia_anterior)}`, nuevo: `${formatMoney(r.excedente_nuevo === null ? null : decimal(r.excedente_nuevo))} · ${text(r.evidencia_nueva)}`, actor: text(r.actor_id), fecha: text(r.created_at), motivo: text(r.motivo) });
  for (const r of list(a.rectificaciones_imputaciones)) history.push({ key: text(r.operacion_id), tipo: "Rectificación de imputación", entidad: text(r.honorario_retiro_id), anterior: `${label(r.ciclo_anterior_id)} · ${text(r.motivo_anterior)}`, nuevo: label(r.ciclo_nuevo_id), actor: text(r.actor_id), fecha: text(r.created_at), motivo: text(r.motivo) });
  return { declarations, assignments, history: history.sort((x, y) => y.fecha.localeCompare(x.fecha)) };
}
function validDate(s: string) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0,10) === s; }
export function buildCommand(form: FormData): { name: string; args: Record<string, string | null> } {
  const get = (key: string) => text(form.get(key)).trim();
  const key = (name: string) => { const s = get(name); if (!uuid.test(s)) throw new Error("Identificador inválido."); return s; };
  const note = (name: string) => { const s = get(name); if (!s || s.length > 2000) throw new Error("Completá evidencia y motivo (máximo 2000 caracteres)."); return s; };
  const amount = () => { const raw = get("importe").replace(",", "."); if (!/^\d{1,14}(\.\d{1,2})?$/.test(raw)) throw new Error("Ingresá un importe sin separadores de miles y con hasta dos decimales."); return decimal(raw); };
  const kind = get("tipo");
  if (kind === "preparar") {
    const end = get("fecha_vencimiento");
    if (!validDate(end) || !validDate(get("fecha_inicio"))) throw new Error("Fecha de ciclo inválida.");
    return { name: "preparar_cierre_financiero_admin", args: { p_fecha_vencimiento: end, p_excedente_declarado: amount(), p_evidencia: note("evidencia") } };
  }
  if (kind === "declaracion" || kind === "retirar_declaracion") return { name: "rectificar_declaracion_ciclo_admin", args: {
    p_operacion_id: key("operacion_id"), p_ciclo_id: key("ciclo_id"), p_version_anterior: version(get("version")),
    p_excedente_nuevo: kind === "retirar_declaracion" ? null : amount(), p_evidencia_nueva: note("evidencia"), p_motivo: note("motivo") } };
  if (kind === "imputar") return { name: "imputar_honorario_ciclo_admin", args: { p_honorario_retiro_id: key("honorario_id"), p_ciclo_id: key("destino"), p_motivo: note("motivo") } };
  if (kind === "imputacion") return { name: "rectificar_imputacion_ciclo_admin", args: {
    p_operacion_id: key("operacion_id"), p_honorario_retiro_id: key("honorario_id"), p_version_anterior: version(get("version")),
    p_ciclo_nuevo_id: get("destino") === "fecha_real" ? null : key("destino"), p_motivo: note("motivo") } };
  if (kind === "incorporacion_tardia") return {
    name: "registrar_incorporacion_tardia_periodo_cierre_admin",
    args: {
      p_ciclo_id: key("ciclo_id"),
      p_periodo_id: key("periodo_id"),
      p_motivo: note("motivo"),
    },
  };
  if (kind === "saldo_apertura") return {
    name: "registrar_saldo_apertura_ciclo_admin",
    args: {
      p_fecha_inicio: get("fecha_inicio"),
      p_fecha_vencimiento: get("fecha_vencimiento"),
      p_saldo_inicial: amount(),
      p_motivo: note("motivo"),
    },
  };
  throw new Error("Operación de preparación no admitida.");
}
