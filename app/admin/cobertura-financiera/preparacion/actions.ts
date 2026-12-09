"use server";
import { mutatePreparation } from "./server";
import type { ActionResult } from "./model";

// También verifica configuración, sesión y permiso administrativo cuando se
// invoca directamente, sin haber visitado la pantalla.
export async function guardarPreparacion(form: FormData): Promise<ActionResult> {
  return mutatePreparation(form);
}
