import { notFound, redirect } from "next/navigation";
import { preparationEnabled } from "./config";
import { loadPreparation, PreparationError } from "./server";
import type { PreparationData } from "./model";
import PreparationClient from "./preparation-client";

export default async function PreparationPage() {
  if (!preparationEnabled()) notFound();
  let data: PreparationData | undefined;
  let message = "";
  try {
    data = await loadPreparation();
  } catch (error) {
    if (error instanceof PreparationError && error.kind === "session") redirect("/admin/login");
    message = error instanceof PreparationError ? error.message : "No se pudieron validar los datos de preparación. Revisá las dependencias locales antes de continuar.";
  }
  if (!data) return <section className="rounded-xl border border-red-200 bg-red-50 p-6" role="alert">
    <h1 className="text-2xl font-bold">Cierre de ciclo — Preparación</h1>
    <p className="mt-3">{message}</p>
  </section>;
  return <PreparationClient data={data} />;
}
