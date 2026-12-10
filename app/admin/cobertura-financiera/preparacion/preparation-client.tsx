"use client";

import { useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { guardarPreparacion } from "./actions";
import { cycleKey, cycleLabel, dateLabel, formatMoney, type PreparationData } from "./model";

const panel = "rounded-xl border border-[var(--hugella-border)] bg-white p-5 space-y-4";
const input = "field-control";
function Hidden({ name, value }: { name: string; value: string }) { return <input type="hidden" name={name} value={value} />; }
function MutationForm({ children, label, id }: { children: ReactNode; label: string; id: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [frozen, setFrozen] = useState<FormData | null>(null);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(false);
  const inFlight = useRef(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || saved || reload) return;
    const payload = frozen ?? new FormData(event.currentTarget);
    if (!frozen) payload.set("operacion_id", crypto.randomUUID());
    inFlight.current = true;
    startTransition(async () => {
      try {
        const result = await guardarPreparacion(payload);
        if (result.ok) {
          setSaved(true);setFrozen(null);setMessage("Operación registrada. Actualizando datos…");router.refresh();
        } else {
          setMessage(result.message);setFrozen(result.uncertain ? payload : null);setReload(Boolean(result.reload));
        }
      } catch {
        setFrozen(payload);setMessage("Resultado incierto. Reintentá la misma operación para evitar duplicados.");
      } finally { inFlight.current = false; }
    });
  }
  return <form id={id} onSubmit={submit} className="space-y-3">
    <fieldset disabled={pending || saved || Boolean(frozen) || reload} className="space-y-3">{children}</fieldset>
    <button className="button-primary" disabled={pending || saved || reload} type="submit">
      {pending ? "Guardando…" : frozen ? "Reintentar misma operación" : label}
    </button>
    {message && <p role={saved ? "status" : "alert"} className="text-sm">{message}</p>}
    {reload && <button type="button" className="underline" onClick={() => router.refresh()}>Recargar versiones antes de continuar</button>}
  </form>;
}
export default function PreparationClient({ data }: { data: PreparationData }) {
  const [selectedKey, setSelectedKey] = useState(data.cycles[0] ? cycleKey(data.cycles[0]) : "");
  const [selectedHonorario, setSelectedHonorario] = useState(data.honorarios[0]?.id ?? "");
  // Incluye ciclos históricos retirados para poder consultar y rectificar su historial.
  const cycles = [...data.cycles];
  for (const declaration of data.declarations) if (!cycles.some(c => cycleKey(c) === cycleKey(declaration))) cycles.push(declaration);
  cycles.sort((a,b) => a.fecha_vencimiento.localeCompare(b.fecha_vencimiento) || a.fecha_inicio.localeCompare(b.fecha_inicio));
  const selected = cycles.find(c => cycleKey(c) === selectedKey) ?? cycles[0];
  const declaration = data.declarations.find(d => selected && cycleKey(d) === cycleKey(selected));
  const current = data.coverage?.find(c => selected && cycleKey(c) === cycleKey(selected));
  const live = data.declarations.filter(d => d.excedente_declarado !== null && data.cycles.some(c => cycleKey(c) === cycleKey(d)));
  const honorario = data.honorarios.find(h => h.id === selectedHonorario) ?? data.honorarios[0];
  const assignment = data.assignments.find(i => i.honorario_retiro_id === honorario?.id);
  const labelFor = (id: string | null) => {
    const d = data.declarations.find(d => d.id === id);
    return d ? cycleLabel(d) : "Por fecha real";
  };
  const naturalLabel = (date: string) => {
    const c = data.cycles.find(c => c.fecha_inicio <= date && date <= c.fecha_vencimiento);
    return c ? cycleLabel(c) : "Fuera de los ciclos disponibles";
  };
  return <>
    <section className="space-y-2">
      <p className="section-kicker">Finanzas · HUGELLA</p>
      <h1 className="text-3xl font-bold">Cierre de ciclo — Preparación</h1>
      <p>Declaraciones e imputaciones auditadas. Los saldos son provisionales y no constituyen un cierre definitivo.</p>
    </section>
    {data.coverageError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4">{data.coverageError}</p>}
    {!cycles.length && <p>No hay ciclos disponibles. Revisá las dependencias financieras locales.</p>}
    {selected && <section className={panel}>
      <label htmlFor="selected-cycle" className="field-label">Ciclo financiero</label>
      <select id="selected-cycle" className={input} value={cycleKey(selected)} onChange={e=>setSelectedKey(e.target.value)}>
        {cycles.map(c=><option key={cycleKey(c)} value={cycleKey(c)}>{cycleLabel(c)}{data.cycles.some(x=>cycleKey(x)===cycleKey(c)) ? "" : " · límites anteriores"}</option>)}
      </select>
      <p className="text-sm">Cada ciclo utiliza sus fechas exactas; no necesariamente coincide con un mes calendario.</p>
      {current ? <>
        <p role="status" className={current.estado_cierre === "PENDIENTE_CONCILIACION" ? "rounded-lg bg-amber-50 p-3 font-semibold text-amber-900" : "font-semibold"}>
          {current.estado_cierre === "PENDIENTE_CONCILIACION" ? "Diferencia pendiente de conciliación" : current.estado_cierre === "SIN_DECLARACION" ? "Sin declaración" : "Coincidencia numérica pendiente de revisión"}
        </p>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ["Excedente calculado antes de distribuir", current.resultado_antes_distribucion],
            ["Excedente declarado", current.excedente_declarado],
            ["Diferencia pendiente (declarado − calculado)", current.diferencia_pendiente],
            ["Honorarios distribuidos al ciclo", current.distribucion_imputada],
            ["Saldo trasladable calculado · provisional", current.saldo_final],
          ].map(([label,value])=><div key={label}><dt className="text-sm">{label}</dt><dd className="mt-1 text-xl font-semibold">{value === null && label?.startsWith("Diferencia") ? "Sin declaración" : formatMoney(value)}</dd></div>)}
        </dl>
        <p className="text-sm">El saldo trasladable es el resultado calculado menos la distribución. Una diferencia pendiente no se elimina ajustando importes; un saldo negativo se conserva.</p>
        {selected && data.lateIncorporations.filter(i =>
          i.fecha_inicio === selected.fecha_inicio &&
          i.fecha_vencimiento === selected.fecha_vencimiento
        ).map(i => (
          <div key={i.id} className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-2">
            <h3 className="font-semibold text-amber-950">Incorporación posterior documentada</h3>
            <p className="text-sm">
              {i.tarjeta}: {formatMoney(i.importe_obligaciones)} en obligaciones
              del período, incorporado después del vencimiento de este ciclo.
            </p>
            <p className="text-sm">
              El excedente declarado fue {formatMoney(current.excedente_declarado)}
              y el resultado calculado actualmente es {formatMoney(current.resultado_antes_distribucion)}.
            </p>
            <p className="text-sm">
              Diferencia pendiente: {current.diferencia_pendiente === null
                ? "Sin declaración"
                : formatMoney(current.diferencia_pendiente)}.
              Este registro ayuda a explicar el cambio histórico, pero no
              constituye dinero disponible ni resuelve por sí solo la conciliación.
            </p>
          </div>
        ))}
      </> : <p>No hay cálculo disponible para estos límites. No se reemplaza por cero.</p>}
    </section>}
    {selected && <section className={panel}>
      <h2 className="text-xl font-bold">{declaration ? "Rectificar declaración" : "Preparar declaración"}</h2>
      <p className="text-sm">Registrá el excedente respaldado por evidencia. Cambiar la declaración no modifica el saldo calculado.</p>
      <MutationForm key={`d:${cycleKey(selected)}:${declaration?.version ?? "nueva"}`} id="declaration-form" label={declaration ? "Registrar rectificación de declaración" : "Preparar declaración"}>
        <Hidden name="fecha_inicio" value={selected.fecha_inicio} /><Hidden name="fecha_vencimiento" value={selected.fecha_vencimiento} />
        {declaration ? <>
          <Hidden name="ciclo_id" value={declaration.id} /><Hidden name="version" value={declaration.version} />
          <label className="field-label" htmlFor="declaration-kind">Operación</label>
          <select className={input} id="declaration-kind" name="tipo" defaultValue="declaracion"><option value="declaracion">Rectificar importe o evidencia</option><option value="retirar_declaracion">Retirar declaración conservando historial</option></select>
          <p className="text-sm">Para retirar una declaración, retirá o trasladá primero sus imputaciones. En esa operación no se utiliza el campo importe.</p>
        </> : <Hidden name="tipo" value="preparar" />}
        <label className="field-label" htmlFor="declared-amount">Excedente declarado</label>
        <input id="declared-amount" name="importe" className={input} inputMode="decimal" placeholder="1702078,18" defaultValue={declaration?.excedente_declarado ?? ""} />
        <p className="text-sm">Sin separadores de miles; hasta dos decimales. No se completa automáticamente con el resultado calculado.</p>
        <label className="field-label" htmlFor="declaration-evidence">Evidencia de la declaración</label>
        <textarea id="declaration-evidence" name="evidencia" className={input} required maxLength={2000} defaultValue={declaration?.evidencia ?? ""} />
        {declaration && <><label className="field-label" htmlFor="declaration-reason">Motivo de rectificación</label><textarea id="declaration-reason" name="motivo" className={input} required maxLength={2000} /></>}
      </MutationForm>
    </section>}
    <section className={panel}>
      <h2 className="text-xl font-bold">Honorarios: fecha real e imputación financiera</h2>
      {!data.honorarios.length ? <p>No hay honorarios registrados.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm">
        <thead><tr><th>Fecha real</th><th>Persona</th><th>Importe original</th><th>Imputación financiera vigente</th><th>Estado</th></tr></thead>
        <tbody>{data.honorarios.map(h=>{
          const i=data.assignments.find(i=>i.honorario_retiro_id===h.id);
          return <tr key={h.id} className="border-b"><td className="py-3">{dateLabel(h.fecha)}</td><td>{h.persona}</td><td>{formatMoney(h.importe)}</td><td>{i?.ciclo_id ? labelFor(i.ciclo_id) : `${naturalLabel(h.fecha)} · por fecha real`}</td><td>{h.estado === "ANULADO" ? "Anulado · no se descuenta" : "Válido"}</td></tr>;
        })}</tbody>
      </table></div>}
      {honorario && <>
        <label className="field-label" htmlFor="selected-honorario">Honorario a imputar o rectificar</label>
        <select id="selected-honorario" className={input} value={honorario.id} onChange={e=>setSelectedHonorario(e.target.value)}>
          {data.honorarios.map(h=><option key={h.id} value={h.id}>{dateLabel(h.fecha)} · {h.persona} · {formatMoney(h.importe)}{h.estado === "ANULADO" ? " · anulado" : ""}</option>)}
        </select>
        <p className="text-sm">Se conservan el identificador, la fecha y el importe del movimiento. Sólo cambia su imputación financiera.</p>
        {honorario.estado === "ANULADO" && !assignment ? <p>Un honorario anulado no admite nuevas imputaciones.</p> :
        <MutationForm key={`h:${honorario.id}:${assignment?.version ?? "nueva"}`} id="assignment-form" label={assignment ? "Registrar rectificación de imputación" : "Imputar honorario"}>
          <Hidden name="tipo" value={assignment ? "imputacion" : "imputar"} /><Hidden name="honorario_id" value={honorario.id} />
          {assignment && <Hidden name="version" value={assignment.version} />}
          <label className="field-label" htmlFor="assignment-target">Ciclo de origen</label>
          <select id="assignment-target" name="destino" className={input} required defaultValue={assignment?.ciclo_id && live.some(d=>d.id===assignment.ciclo_id) ? assignment.ciclo_id : assignment ? "fecha_real" : ""}>
            {!assignment && <option value="">Seleccioná una declaración vigente</option>}
            {assignment && <option value="fecha_real">Por fecha real · retirar imputación explícita</option>}
            {honorario.estado !== "ANULADO" && live.map(d=><option key={d.id} value={d.id}>{cycleLabel(d)}</option>)}
          </select>
          {!live.length && <p>Prepará una declaración con límites vigentes antes de asignarle honorarios.</p>}
          <label className="field-label" htmlFor="assignment-reason">Motivo de imputación o rectificación</label>
          <textarea id="assignment-reason" name="motivo" className={input} required maxLength={2000} />
        </MutationForm>}
      </>}
    </section>
    <section className={panel}>
      <h2 className="text-xl font-bold">Saldo inicial confirmado</h2>
      <p className="text-sm">
        Registro auditado del dinero disponible al comenzar un ciclo.
        No modifica pagos ni declaraciones anteriores.
      </p>
      {data.openingBalances.map(a => (
        <p key={a.id} className="text-sm">
          {dateLabel(a.fecha_inicio)} → {dateLabel(a.fecha_vencimiento)}
          {" · "}Saldo inicial: {formatMoney(a.saldo_inicial)}
          {" · "}{a.motivo}
        </p>
      ))}
      {!data.openingBalances.some(a =>
        a.fecha_inicio === "2026-12-02" &&
        a.fecha_vencimiento === "2026-12-28"
      ) && (
        <MutationForm id="opening-balance-form" label="Registrar saldo inicial de diciembre">
          <Hidden name="tipo" value="saldo_apertura" />
          <Hidden name="fecha_inicio" value="2026-12-02" />
          <Hidden name="fecha_vencimiento" value="2026-12-28" />
          <Hidden name="importe" value="0" />
          <label className="field-label" htmlFor="opening-reason">Motivo</label>
          <textarea
            id="opening-reason"
            name="motivo"
            className={input}
            required
            minLength={10}
            maxLength={2000}
            defaultValue="Saldo inicial confirmado en cero: el excedente del ciclo anterior fue distribuido completamente. La diferencia histórica de Visa Facu permanece pendiente de conciliación."
          />
        </MutationForm>
      )}
    </section>

    <section className={panel}>
      <h2 className="text-xl font-bold">Incorporaciones tardías de períodos</h2>
      <p className="text-sm">
        Registro histórico de períodos incorporados después del vencimiento
        de un ciclo. Esta operación no modifica pagos, declaraciones ni saldos.
      </p>

      {data.lateIncorporations.length > 0 ? (
        <ul className="space-y-3">
          {data.lateIncorporations.map(i => (
            <li key={i.id} className="border-b pb-3 text-sm">
              <p className="font-semibold">
                {i.tarjeta} · {dateLabel(i.fecha_inicio)} a {dateLabel(i.fecha_vencimiento)}
              </p>
              <p>Obligaciones documentadas: {formatMoney(i.importe_obligaciones)}</p>
              <p>Período creado: {i.fecha_creacion_periodo}</p>
              <p>Registro de auditoría: {i.fecha_registro}</p>
              <p>Motivo: {i.motivo}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">Todavía no hay incorporaciones tardías registradas.</p>
      )}

      {!data.lateIncorporations.some(i =>
        i.tarjeta === "Visa Facu" &&
        i.fecha_inicio === "2026-11-03" &&
        i.fecha_vencimiento === "2026-12-01"
      ) && (
        <div className="border-t pt-4">
          <h3 className="font-semibold">Caso histórico: Visa Facu · noviembre 2026</h3>
          <p className="text-sm">
            Período con vencimiento 01/12/2026, creado el 08/12/2026.
            Importe identificado: $ 615.504,71. No representa dinero disponible.
          </p>
          <MutationForm
            id="late-incorporation-form"
            label="Registrar incorporación tardía de Visa Facu"
          >
            <Hidden name="tipo" value="incorporacion_tardia" />
            <Hidden name="ciclo_id" value="b7c98ee8-1004-42fb-9344-96457892dfc2" />
            <Hidden name="periodo_id" value="3dd5ba14-0d1d-4cc7-a612-fd108e805e2d" />
            <label className="field-label" htmlFor="late-incorporation-reason">
              Motivo documentado
            </label>
            <textarea
              id="late-incorporation-reason"
              name="motivo"
              className={input}
              required
              minLength={10}
              maxLength={2000}
              defaultValue="El período Visa Facu con vencimiento 01/12/2026 fue creado el 08/12/2026, después de la distribución del excedente declarado para el ciclo 03/11/2026 al 01/12/2026. Se documenta su incorporación posterior, sin modificar la declaración original, los pagos ni los saldos."
            />
          </MutationForm>
        </div>
      )}
    </section>

    <section className={panel}>
      <h2 className="text-xl font-bold">Historial auditado</h2>
      {!data.history.length ? <p>Todavía no hay declaraciones ni imputaciones.</p> : <ul className="space-y-4">{data.history.map((h,i)=><li key={`${h.key}:${i}`} className="border-b pb-3 text-sm">
        <p className="font-semibold">{h.tipo} · {h.entidad}</p><p>Anterior: {h.anterior}</p><p>Nuevo: {h.nuevo}</p>
        <p>Motivo / evidencia: {h.motivo}</p><p>Actor: {h.actor} · <time dateTime={h.fecha}>{h.fecha}</time></p>
      </li>)}</ul>}
    </section>
  </>;
}
