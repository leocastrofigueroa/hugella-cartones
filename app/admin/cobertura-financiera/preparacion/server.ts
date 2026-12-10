import "server-only";
import { createClient } from "@/utils/supabase/server";
import { preparationEnabled } from "./config";
import { buildCommand, decimal, list, normalizeAudit, normalizeCoverage, normalizeCycle, text, type PreparationData, type ActionResult } from "./model";

type FailureKind = "disabled" | "session" | "forbidden" | "dependency";
export class PreparationError extends Error {
  constructor(public kind: FailureKind, message: string) { super(message); }
}
export function requirePreparation() {
  if (!preparationEnabled()) throw new PreparationError("disabled", "Preparación deshabilitada. Requiere habilitación explícita y Supabase local.");
}
function failure(error: { code?: string; message?: string }): never {
  if (error.code === "42501") throw new PreparationError("forbidden", "Acceso restringido a administradores de HUGELLA.");
  throw new PreparationError("dependency", "No están disponibles las dependencias locales de preparación. Verificá el esquema y la migración 202612080001; no se utilizan datos de reemplazo.");
}
async function authorize() {
  requirePreparation();
  const client = await createClient();
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims?.sub) throw new PreparationError("session", "La sesión venció. Ingresá nuevamente.");
  // Esta RPC comprueba auth.uid() y es_admin_hugella dentro de PostgreSQL.
  // No usamos el helper privado ni un cliente con clave secreta.
  const result = await client.rpc("obtener_auditoria_cierres_preparacion_admin");
  if (result.error) failure(result.error);
  return { client, audit: normalizeAudit(result.data) };
}
export async function loadPreparation(): Promise<PreparationData> {
  const { client, audit } = await authorize();
  const [base, coverage, honorarios, incorporaciones, aperturas] = await Promise.all([
    client.rpc("obtener_cobertura_financiera_admin"),
    client.rpc("obtener_cobertura_financiera_preparacion_admin"),
    client.rpc("listar_honorarios_retiros_admin"),
    client.rpc("listar_incorporaciones_tardias_cierre_admin"),
    client.rpc("listar_saldos_apertura_ciclos_admin"),
  ]);
  if (base.error) failure(base.error);
  if (honorarios.error) failure(honorarios.error);
  if (incorporaciones.error) failure(incorporaciones.error);
  if (aperturas.error) failure(aperturas.error);
  // El drift bloquea el cálculo, pero conservamos las acciones auditadas de
  // retiro/rectificación necesarias para recuperarse. Nunca mostramos cero.
  const drift = coverage.error?.code === "P0001" && coverage.error.message.includes("límites");
  if (coverage.error && !drift) failure(coverage.error);
  return { ...audit, cycles: list(base.data).map(normalizeCycle),
    coverage: drift ? null : normalizeCoverage(coverage.data),
    coverageError: drift ? "Los límites de un ciclo cambiaron. El cálculo está bloqueado; retirá o rectificá las imputaciones y declaraciones afectadas conservando su historial." : null,
    openingBalances: list(aperturas.data).map(r => ({
      id: text(r.id),
      fecha_inicio: text(r.fecha_inicio),
      fecha_vencimiento: text(r.fecha_vencimiento),
      saldo_inicial: decimal(r.saldo_inicial),
      motivo: text(r.motivo),
      actor_id: text(r.actor_id),
      fecha_registro: text(r.fecha_registro),
    })),
    lateIncorporations: list(incorporaciones.data).map(r => ({
      id: text(r.id),
      fecha_inicio: text(r.fecha_inicio),
      fecha_vencimiento: text(r.fecha_vencimiento),
      tarjeta: text(r.tarjeta),
      fecha_creacion_periodo: text(r.fecha_creacion_periodo),
      importe_obligaciones: decimal(r.importe_obligaciones),
      motivo: text(r.motivo),
      fecha_registro: text(r.fecha_registro),
    })),
    honorarios: list(honorarios.data).map(r => {
      const state = text(r.estado);
      if (state !== "VALIDO" && state !== "ANULADO") throw new Error("Estado de honorario incompatible.");
      return { id: text(r.id), fecha: text(r.fecha), persona: text(r.persona), importe: decimal(r.importe), estado: state };
    }),
  };
}
export async function mutatePreparation(form: FormData): Promise<ActionResult> {
  let mutationStarted = false;
  try {
    requirePreparation();
    const command = buildCommand(form);
    const { client } = await authorize();
    if (command.name === "preparar_cierre_financiero_admin") {
      const current = await client.rpc("obtener_cobertura_financiera_admin");
      if (current.error) failure(current.error);
      if (!list(current.data).some(c => c.fecha_inicio === form.get("fecha_inicio") && c.fecha_vencimiento === form.get("fecha_vencimiento")))
        return { ok: false, message: "El ciclo cambió desde que abriste la pantalla. Recargá sus fechas.", reload: true };
    }
    mutationStarted = true;
    const result = await client.rpc(command.name, command.args);
    if (result.error) {
      if (command.name === "registrar_incorporacion_tardia_periodo_cierre_admin") {
        if (result.error.code === "23505") {
          return {
            ok: false,
            message: "Esta incorporación ya está registrada. Recargá la pantalla para consultar el historial.",
            reload: true,
          };
        }
        if (!["42501", "PGRST202", "42883", "42P01", "42703", "P0001", "22023", "23514", "23503", "40001"].includes(result.error.code ?? "")) {
          return {
            ok: false,
            message: "No se pudo confirmar el registro. Recargá la pantalla y verificá el historial antes de intentar nuevamente.",
            reload: true,
          };
        }
      }
      if (["42501", "PGRST202", "42883", "42P01", "42703"].includes(result.error.code ?? "")) failure(result.error);
      if (["P0001", "22023", "23505", "23514", "23503", "40001"].includes(result.error.code ?? ""))
        return { ok: false, message: result.error.message.slice(0, 350), reload: result.error.code === "40001" };
      // Un error de transporte puede llegar después del commit. Se conserva la
      // misma operación y payload al reintentar; no se inventa un nuevo UUID.
      return { ok: false, message: "No se pudo verificar el resultado. Reintentá la misma operación o recargá para revisar el historial.", uncertain: true };
    }
    const valid = command.name === "imputar_honorario_ciclo_admin" ? result.data === null
      : (command.name === "preparar_cierre_financiero_admin" || command.name === "registrar_incorporacion_tardia_periodo_cierre_admin" || command.name === "registrar_saldo_apertura_ciclo_admin") ? typeof result.data === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.data)
      : String(result.data) === (BigInt(command.args.p_version_anterior ?? "-1") + BigInt(1)).toString();
    if (!valid) {
      if (command.name === "registrar_incorporacion_tardia_periodo_cierre_admin")
        return { ok: false, message: "No se pudo confirmar el registro. Recargá y verificá el historial antes de intentar nuevamente.", reload: true };
      return { ok: false, message: "Respuesta inesperada. Revisá el historial o reintentá la misma operación.", uncertain: true };
    }
    return { ok: true };
  } catch (error) {
    if (mutationStarted && ["incorporacion_tardia", "saldo_apertura"].includes(String(form.get("tipo"))))
      return { ok: false, message: "La operación pudo haberse registrado. Recargá y comprobá el historial antes de intentar nuevamente.", reload: true };
    if (error instanceof PreparationError) return { ok: false, message: error.message };
    if (!mutationStarted && error instanceof Error && !/fetch|network|timeout/i.test(error.message)) return { ok: false, message: error.message.slice(0, 250) };
    return { ok: false, message: "No se pudo verificar el resultado. Conservá la operación para reintentar.", uncertain: true };
  }
}
