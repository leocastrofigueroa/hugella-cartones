// Configuración privada del servidor.
// La preparación se habilita únicamente con autorización explícita.

const PRODUCTION_PROJECT = "tfsjbeutuhawuyqfxzln.supabase.co";

export function preparationEnabled(
  env: Record<string, string | undefined> = process.env
) {
  if (env.HUGELLA_CIERRE_PREPARACION_ENABLED !== "true") {
    return false;
  }

  try {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "");

    if (url.username || url.password) return false;

    const isLocal =
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      ["http:", "https:"].includes(url.protocol);

    const isProduction =
      url.protocol === "https:" &&
      url.hostname === PRODUCTION_PROJECT &&
      url.port === "";

    return isLocal || isProduction;
  } catch {
    return false;
  }
}

export const preparationPath =
  "/admin/cobertura-financiera/preparacion";