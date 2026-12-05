// Moonly Stream · Chat IA: el "slug" de un canal de Kick (lo que va en la URL).
//
// Kick guarda el slug en minúsculas y cambia los guiones bajos del nombre por
// guiones: el usuario LAS_VALIJAS tiene el slug las-valijas. Quien escribe el
// nombre tal cual (con _) consultaba un canal que no existe y el bot se quedaba
// en "Esperando live". Se prueban las variantes en este orden y se guarda la
// que Kick reconoce.

export function kickSlugVariants(name: string): string[] {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/^.*kick\.com\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/[^a-z0-9_-]/g, "");
  if (!base) return [];
  return [
    ...new Set([base.replace(/_/g, "-"), base, base.replace(/-/g, "_"), base.replace(/[-_]/g, "")]),
  ].filter(Boolean);
}
