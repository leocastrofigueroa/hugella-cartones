"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { createClient } from "@/utils/supabase/client";
import styles from "./admin.module.css";
import CreditSearch from "./credit-search";
import CreditResults from "./credit-results";
import CreditDetail from "./credit-detail";
import CreditFullDetail from "./credit-full-detail";
import CreditClosureForm from "./credit-closure";
import ContractForm from "./contract-form";
import PaymentForm from "./payment-form";
import PaymentHistory from "./payment-history";
import { focusStyle, money, isClosedCredit, type CreditClosure, type CreditClosureInput, type Credit, type PaymentAnnulmentResult, type PaymentCorrectionInput, type PaymentCorrectionResult, type PaymentHistoryItem, type PaymentInput, type PaymentResult } from "./admin-types";

type SearchStatus = "idle" | "loading" | "done" | "error";

export default function AdminDashboard({ email }: { email: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Credit[]>([]);
  const [selected, setSelected] = useState<Credit | null>(null);
  const [fichaVersion, setFichaVersion] = useState(0);
  const [searchStatus, setSearchStatus] = useState<SearchStatus>("idle");
  const [submitting, setSubmitting] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [annulling, setAnnulling] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [success, setSuccess] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [history, setHistory] = useState<PaymentHistoryItem[]>([]);
  const [historyStatus, setHistoryStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [historyError, setHistoryError] = useState("");
  const [formVersion, setFormVersion] = useState(0);
  const [closing, setClosing] = useState(false);
  // Synchronous lock covers searches, payment submission, and its refresh.
  const busy = useRef(false);
  const historyRequest = useRef(0);
  const disabled = searchStatus === "loading" || submitting || annulling || correcting || closing;

  async function loadPaymentHistory(creditId: string) {
    const requestId = ++historyRequest.current;
    setHistory([]);
    setHistoryError("");
    setHistoryStatus("loading");
    try {
      const { data, error } = await createClient().rpc("obtener_historial_pagos_admin", { p_credito_id: creditId });
      if (error || !Array.isArray(data)) throw new Error("History request failed");
      if (requestId !== historyRequest.current) return;
      setHistory(data as PaymentHistoryItem[]);
      setHistoryStatus("success");
    } catch {
      if (requestId !== historyRequest.current) return;
      setHistoryError("No se pudo consultar el historial de pagos. Intentá nuevamente.");
      setHistoryStatus("error");
    }
  }

  async function searchCredits() {
    if (busy.current) return;
    const normalized = query.trim();
    setSelected(null);
    setResults([]);
    setSearchError("");
    setPaymentError("");
    setSuccess("");
    setRefreshError("");
    historyRequest.current += 1;
    setHistory([]);
    setHistoryStatus("idle");
    setHistoryError("");
    if (!normalized) {
      setSearchStatus("idle");
      return;
    }

    busy.current = true;
    setSearchStatus("loading");
    try {
      const { data, error } = await createClient().rpc("buscar_creditos_admin", { p_busqueda: normalized });
      if (error) {
        setSearchError(error.code === "42501" ? "Tu cuenta no tiene permisos de administración." : "No se pudo realizar la búsqueda. Intentá nuevamente.");
        setSearchStatus("error");
        return;
      }
      if (data !== null && !Array.isArray(data)) throw new Error("Invalid search response");
      setResults((data ?? []) as Credit[]);
      setSearchStatus("done");
    } catch {
      setSearchError("No se pudo realizar la búsqueda. Revisá tu conexión e intentá nuevamente.");
      setSearchStatus("error");
    } finally {
      busy.current = false;
    }
  }

  function selectCredit(credit: Credit) {
    if (busy.current || selected?.credito_id === credit.credito_id) return;
    setSelected(credit);
    setHistory([]);
    setHistoryError("");
    setHistoryStatus("idle");
    setPaymentError("");
    setSuccess("");
    setRefreshError("");
    void loadPaymentHistory(credit.credito_id);
  }

  async function handlePayment(input: PaymentInput) {
    if (busy.current || !selected) return;
    const credit = selected;
    busy.current = true;
    setSubmitting(true);
    setPaymentError("");
    setSuccess("");
    setRefreshError("");

    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("registrar_pago_admin", {
        p_credito_id: credit.credito_id,
        p_fecha_pago: input.p_fecha_pago,
        p_importe: input.p_importe,
        p_medio_pago: input.p_medio_pago,
        p_observaciones: input.p_observaciones,
      });
      if (error) {
        setPaymentError("No se pudo registrar el pago. Revisá los datos ingresados y los permisos de tu cuenta.");
        return;
      }
      const payment = (Array.isArray(data) ? data[0] : undefined) as PaymentResult | undefined;
      if (!payment) {
        setPaymentError("No recibimos la confirmación del pago. Verificá si se registró antes de volver a enviarlo.");
        return;
      }

      setFichaVersion(version => version + 1);
      setSuccess(`Pago registrado para ${credit.codigo_credito}. Se aplicaron ${payment.cuotas_aplicadas} cuota${payment.cuotas_aplicadas === 1 ? "" : "s"} y el remanente acumulado es ${money.format(Number(payment.remanente))}.`);
      setFormVersion((version) => version + 1);
      setRefreshing(true);
      // Refresh separately: it must never erase a confirmed payment message.
      try {
        const { data: refreshed, error: refreshFailure } = await supabase.rpc("buscar_creditos_admin", { p_busqueda: credit.codigo_credito });
        if (refreshFailure || !Array.isArray(refreshed)) throw new Error("Credit refresh failed");
        const updated = (refreshed as Credit[]).find((item) => item.credito_id === credit.credito_id);
        if (!updated) throw new Error("Credit missing from refresh");
        setSelected(updated);
        setResults((current) => current.map((item) => item.credito_id === updated.credito_id ? updated : item));
        await loadPaymentHistory(updated.credito_id);
      } catch {
        historyRequest.current += 1;
        setSelected(null);
        setHistory([]);
        setHistoryStatus("idle");
        setResults([]);
        setSearchStatus("idle");
        setRefreshError("El pago ya fue registrado, pero no pudimos actualizar la ficha. Volvé a buscar el crédito para ver sus datos actuales. No vuelvas a registrar este pago.");
      }
    } catch {
      setPaymentError("Se interrumpió la comunicación al registrar el pago. Verificá si se registró antes de volver a enviarlo.");
    } finally {
      setRefreshing(false);
      setSubmitting(false);
      busy.current = false;
    }
  }

  async function handleCorrection(payment: PaymentHistoryItem, input: PaymentCorrectionInput, operationId: string) {
    if (busy.current || !selected) return "Hay otra operación en curso. Intentá nuevamente.";
    const credit = selected;
    busy.current = true;
    setCorrecting(true);
    setSuccess("");
    setPaymentError("");
    setRefreshError("");
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("corregir_pago_admin", {
        p_pago_id: payment.pago_id,
        p_operacion_id: operationId,
        ...input,
      });
      if (error) {
        return error.code === "42501"
          ? "Tu cuenta no tiene permisos para corregir pagos."
          : "No se pudo corregir el pago. Revisá los datos, el importe pendiente y que el pago siga válido.";
      }
      const correction = (Array.isArray(data) ? data[0] : undefined) as PaymentCorrectionResult | undefined;
      if (!correction || correction.operacion_id !== operationId || correction.pago_original_id !== payment.pago_id
        || correction.credito_id !== credit.credito_id || !correction.pago_nuevo_id) {
        return "No recibimos una confirmación válida. Verificá el historial antes de reintentar.";
      }
      setFichaVersion(version => version + 1);
      setSuccess("Pago corregido correctamente. El original permanece anulado en el historial.");
      try {
        const { data: refreshed, error: refreshFailure } = await supabase.rpc("buscar_creditos_admin", { p_busqueda: credit.codigo_credito });
        if (refreshFailure || !Array.isArray(refreshed)) throw new Error("Credit refresh failed");
        const updated = (refreshed as Credit[]).find((item) => item.credito_id === credit.credito_id);
        if (!updated) throw new Error("Credit missing from refresh");
        setSelected(updated);
        setResults((current) => current.map((item) => item.credito_id === updated.credito_id ? updated : item));
        await loadPaymentHistory(updated.credito_id);
      } catch {
        historyRequest.current += 1;
        setSelected(null);
        setHistory([]);
        setHistoryStatus("idle");
        setResults([]);
        setSearchStatus("idle");
        setRefreshError("El pago ya fue corregido, pero no pudimos actualizar la ficha. Volvé a buscar el crédito. No vuelvas a corregir este pago.");
      }
      return null;
    } catch {
      return "Se interrumpió la comunicación. Verificá el historial antes de reintentar esta misma solicitud.";
    } finally {
      setCorrecting(false);
      busy.current = false;
    }
  }

  async function handleAnnulment(payment: PaymentHistoryItem, reason: string, operationId: string) {
    if (busy.current || !selected) return "Hay otra operación en curso. Intentá nuevamente.";
    const credit = selected;
    busy.current = true;
    setAnnulling(true);
    setSuccess("");
    setPaymentError("");
    setRefreshError("");

    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("anular_pago_admin", {
        p_pago_id: payment.pago_id,
        p_operacion_id: operationId,
        p_motivo: reason,
      });

      if (error) {
        return error.code === "42501"
          ? "Tu cuenta no tiene permisos para anular pagos."
          : "No se pudo anular el pago. Revisá el estado del pago e intentá nuevamente.";
      }

      const annulment = (Array.isArray(data) ? data[0] : undefined) as PaymentAnnulmentResult | undefined;
      if (!annulment || annulment.pago_id !== payment.pago_id || annulment.estado_pago !== "ANULADO") {
        return "No recibimos una confirmación válida. Verificá el historial antes de reintentar.";
      }

      setFichaVersion(version => version + 1);
      setSuccess(`Pago de ${money.format(Number(payment.importe))} anulado correctamente.`);

      try {
        const { data: refreshed, error: refreshFailure } = await supabase.rpc("buscar_creditos_admin", { p_busqueda: credit.codigo_credito });
        if (refreshFailure || !Array.isArray(refreshed)) throw new Error("Credit refresh failed");
        const updated = (refreshed as Credit[]).find((item) => item.credito_id === credit.credito_id);
        if (!updated) throw new Error("Credit missing from refresh");
        setSelected(updated);
        setResults((current) => current.map((item) => item.credito_id === updated.credito_id ? updated : item));
        await loadPaymentHistory(updated.credito_id);
      } catch {
        historyRequest.current += 1;
        setSelected(null);
        setHistory([]);
        setHistoryStatus("idle");
        setResults([]);
        setSearchStatus("idle");
        setRefreshError("El pago ya fue anulado, pero no pudimos actualizar la ficha. Volvé a buscar el crédito para ver sus datos actuales. No vuelvas a anular este pago.");
      }

      return null;
    } catch {
      return "Se interrumpió la comunicación. Verificá el historial antes de reintentar esta misma solicitud.";
    } finally {
      setAnnulling(false);
      busy.current = false;
    }
  }

  async function handleClosure(input: CreditClosureInput, operationId: string) {
    if (busy.current || !selected) return "Hay otra operación en curso.";
    const credit = selected;
    busy.current = true;
    setClosing(true);
    setSuccess("");
    setPaymentError("");
    setRefreshError("");
    try {
      const { data, error } = await createClient().rpc("cerrar_credito_admin", {
        p_credito_id: credit.credito_id, p_operacion_id: operationId, ...input,
      });
      if (error) return error.code === "42501" ? "Tu cuenta no tiene permisos para cerrar créditos."
        : "No se pudo cerrar el crédito. Revisá la fecha (no puede preceder a un pago), el motivo y si ya fue cerrado.";
      const closure = (Array.isArray(data) ? data[0] : undefined) as CreditClosure | undefined;
      if (!closure || closure.credito_id !== credit.credito_id || closure.operacion_id !== operationId
        || closure.tipo !== input.p_tipo) return "No recibimos una confirmación válida. Reintentá la misma solicitud.";
      setFichaVersion(version => version + 1);
      const updated = { ...credit, estado: closure.tipo, cuotas_pendientes: 0 };
      setSelected(updated);
      setResults(current => current.map(item => item.credito_id === updated.credito_id ? updated : item));
      setSuccess(`Crédito ${credit.codigo_credito} cerrado como ${closure.tipo}. Los pagos históricos se conservaron.`);
      return null;
    } catch {
      return "Se interrumpió la comunicación. Reintentá la misma solicitud para confirmar el cierre.";
    } finally {
      setClosing(false);
      busy.current = false;
    }
  }

  async function handleCreditEdited() {
    if (busy.current || !selected) return;

    const credit = selected;

    busy.current = true;
    setRefreshing(true);
    setSuccess("");
    setPaymentError("");
    setRefreshError("");

    try {
      const supabase = createClient();

      const { data: refreshed, error: refreshFailure } =
        await supabase.rpc("buscar_creditos_admin", {
          p_busqueda: credit.codigo_credito,
        });

      if (refreshFailure || !Array.isArray(refreshed)) {
        throw new Error("Credit refresh failed");
      }

      const updated = (refreshed as Credit[]).find(
        (item) => item.credito_id === credit.credito_id
      );

      if (!updated) {
        throw new Error("Credit missing from refresh");
      }

      setSelected(updated);

      setResults((current) =>
        current.map((item) =>
          item.credito_id === updated.credito_id
            ? updated
            : item
        )
      );

      setFichaVersion((version) => version + 1);

      setSuccess(
        `Crédito ${credit.codigo_credito} modificado correctamente.`
      );
    } catch {
      historyRequest.current += 1;

      setSelected(null);
      setHistory([]);
      setHistoryStatus("idle");
      setResults([]);
      setSearchStatus("idle");

      setRefreshError(
        "La modificación ya fue guardada, pero no pudimos actualizar la ficha. Volvé a buscar el crédito para ver sus datos actuales. No repitas la modificación."
      );
    } finally {
      setRefreshing(false);
      busy.current = false;
    }
  }

  async function signOut() {
    if (busy.current) return;
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <main className={`${styles.root} min-h-screen bg-[var(--canvas)] text-[var(--ink)]`}>
      <header aria-label="Cuenta de administración" className="bg-[var(--hugella-navy-deep)] text-white">
        <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <div className="w-[clamp(9rem,45vw,13.75rem)] min-w-0 max-w-full">
            <Image src="/hugella-logo.png" alt="HUGELLA Equipamiento Comercial" width={2172} height={724} priority className="block h-auto w-full max-w-full object-contain" />
          </div>
          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-4">
            <p className="hidden min-w-0 max-w-xs text-right text-xs text-white/75 [overflow-wrap:anywhere] lg:block">{email}</p>
            <button type="button" disabled={disabled} onClick={signOut} className={`min-h-11 max-w-full rounded-[var(--hugella-radius-sm)] border border-[var(--hugella-gold)]/60 px-4 py-2 whitespace-normal text-sm font-semibold text-[var(--hugella-gold-light)] transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60 ${focusStyle}`}>Cerrar sesión</button>
          </div>
        </div>
      </header>

      <div className="min-w-0">
        <header className="border-b border-[var(--hugella-border)] bg-white px-5 py-6 sm:px-8">
          <div className="mx-auto max-w-6xl">
            <nav className="mb-6 space-y-4" aria-label="Navegación administrativa">
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--hugella-navy-secondary)]">
                  Operación
                </p>

                <div className="flex flex-wrap gap-3">
                  <Link
                    href="/admin/nuevo-credito"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg bg-[var(--hugella-navy)] px-5 py-3 font-semibold text-white ${focusStyle}`}
                  >
                    Nuevo crédito
                  </Link>

                  <Link
                    href="/admin/creditos"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Créditos
                  </Link>

                  <Link
                    href="/admin/compras"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Compras y gastos
                  </Link>

                  <Link
                    href="/admin/clientes"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Clientes
                  </Link>

                  <Link
                    href="/admin/cobros"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Control de cobros
                  </Link>
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--hugella-navy-secondary)]">
                  Finanzas
                </p>

                <div className="flex flex-wrap gap-3">
                  <Link
                    href="/admin/dashboard"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Dashboard
                  </Link>

                  <Link
                    href="/admin/resumen-financiero"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Resumen financiero
                  </Link>

                  <Link
                    href="/admin/finanzas"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Panel financiero
                  </Link>

                  <Link
                    href="/admin/calendario-financiero"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Calendario financiero
                  </Link>

                  <Link
                    href="/admin/proyeccion-mensual"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Proyección mensual
                  </Link>

                  <Link
                    href="/admin/honorarios"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Honorarios y retiros
                  </Link>

                  <Link
                    href="/admin/cobertura-financiera"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Cobertura financiera
                  </Link>

                  <Link
                    href="/admin/cobertura-financiera/preparacion"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Cierres financieros
                  </Link>
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--hugella-navy-secondary)]">
                  Ayuda
                </p>

                <div className="flex flex-wrap gap-3">
                  <Link
                    href="/admin/ayuda"
                    aria-disabled={disabled}
                    onClick={(event) => {
                      if (disabled) event.preventDefault();
                    }}
                    className={`inline-flex min-h-12 items-center rounded-lg border px-5 py-3 font-semibold ${focusStyle}`}
                  >
                    Guía de usuario
                  </Link>
                </div>
              </div>
            </nav>

            <p className="section-kicker">Gestión de cobranzas</p><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Créditos y pagos</h1><p className="mt-2 text-sm text-[var(--hugella-navy-secondary)]">Buscá un crédito, revisá sus cuotas y registrá un pago.</p></div>
        </header>
        <div className="mx-auto max-w-6xl space-y-6 px-5 py-6 sm:px-8 sm:py-8">
          <section aria-label="Búsqueda de créditos" className="rounded-[var(--hugella-radius-card)] border border-[var(--hugella-border)] bg-white p-5 sm:p-6">
            <CreditSearch query={query} onChange={setQuery} onSearch={searchCredits} disabled={disabled} searching={searchStatus === "loading"} />
            <div role="status" aria-live="polite" aria-atomic="true" className="mt-4 text-sm">
              {searchStatus === "idle" && <p className="text-[var(--hugella-navy-secondary)]">Buscá un crédito para comenzar.</p>}
              {searchStatus === "loading" && <p className="font-semibold">Buscando créditos…</p>}
              {searchStatus === "done" && <p>{results.length === 0 ? "No se encontraron créditos para esta búsqueda." : "Seleccioná un resultado para consultar su ficha y registrar un pago."}</p>}
              {searchError && <p className="text-red-800">{searchError}</p>}
            </div>
            {results.length > 0 && <CreditResults credits={results} selectedId={selected?.credito_id} disabled={disabled} onSelect={selectCredit} />}
          </section>

          <div role="status" aria-live="polite" aria-atomic="true" className="space-y-3">
            {success && <p className="rounded-[var(--hugella-radius-sm)] border border-[var(--hugella-gold)] bg-[var(--hugella-gold)]/10 p-4 text-sm font-semibold [overflow-wrap:anywhere]">{success}</p>}
            {refreshing && <p className="text-sm">Actualizando la ficha del crédito…</p>}
            {refreshError && <p className="rounded-[var(--hugella-radius-sm)] border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{refreshError}</p>}
            {paymentError && <p className="rounded-[var(--hugella-radius-sm)] border border-red-200 bg-red-50 p-4 text-sm text-red-800">{paymentError}</p>}
          </div>

          {selected && (
            <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-2">
              <CreditDetail credit={selected} />
              {!isClosedCredit(selected) && <PaymentForm key={`${selected.credito_id}-${formVersion}`} disabled={disabled} refreshing={refreshing} onPayment={handlePayment} />}
              <div className="min-w-0 xl:col-span-2">
                <CreditFullDetail
                  key={selected.credito_id}
                  creditId={selected.credito_id}
                  refreshVersion={fichaVersion}
                  disabled={disabled || refreshing}
                  onEdited={handleCreditEdited}
                />
              </div>
              <CreditClosureForm key={selected.credito_id} credit={selected} disabled={disabled} onClose={handleClosure} />
              <div className="xl:col-span-2"><PaymentHistory status={historyStatus} payments={history} error={historyError} disabled={disabled} onAnnul={handleAnnulment} onCorrect={handleCorrection} /></div>
              <ContractForm credit={selected} />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
