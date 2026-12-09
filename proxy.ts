import { NextResponse, type NextRequest } from "next/server";
import { preparationEnabled, preparationPath } from "./app/admin/cobertura-financiera/preparacion/config";
import { updateSession } from "@/utils/supabase/middleware";

export async function proxy(request: NextRequest) {
  // Evita incluso la autenticación remota del layout/proxy para esta ruta
  // cuando la preparación está deshabilitada o apunta a un Supabase remoto.
  const path = request.nextUrl.pathname;
  if ((path === preparationPath || path.startsWith(`${preparationPath}/`)) && !preparationEnabled())
    return new NextResponse("Not found", { status: 404 });
  return updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
