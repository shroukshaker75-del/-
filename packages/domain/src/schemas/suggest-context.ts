/**
 * Shared Business Brain context block for every "suggest" prompt (rival
 * discovery, brand angles, audience discovery).
 *
 * Suggestion quality lives or dies here. An earlier version fed the model
 * names only ("web", "wallet") and the model filled the gaps with fantasy.
 * This block feeds the important info the brain actually holds: what each
 * offering IS (description), WHO it is for (target customer), what it gives
 * them (benefits), which customers are already tracked (with their problems,
 * so suggestions find gaps instead of duplicates), and which rivals and brand
 * voice already exist. A model with all of that proposes specific,
 * checkable things; a model with names alone confabulates.
 */

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function listToText(value: unknown): string | null {
  if (Array.isArray(value)) {
    const items = value
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter((item) => item.length > 0);
    if (items.length > 0) return items.join("; ");
    return null;
  }
  return text(value);
}

function offeringLine(item: unknown): string | null {
  if (item !== null && typeof item === "object") {
    const obj = item as Record<string, unknown>;
    const name = text(obj.name);
    if (!name) return null;
    const parts = [name];
    const description = text(obj.description);
    if (description) parts.push(description);
    const target = text(obj.targetCustomer);
    if (target) parts.push(`for ${target}`);
    const benefits = listToText(obj.benefits);
    if (benefits) parts.push(`gives: ${benefits}`);
    return parts.join(" — ");
  }
  return text(item);
}

function offeringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(offeringLine)
    .filter((line): line is string => line !== null && line.length > 0);
}

/**
 * One labeled block describing everything the brain knows that matters for
 * suggestions. Pure and React-free so it is unit-testable. Every suggest
 * prompt builder must use this rather than hand-rolling its own context, so
 * a new brain field improves all suggestions at once instead of one.
 */
export function buildSuggestBusinessContext(brain: unknown): string {
  const record: Record<string, unknown> =
    brain !== null && typeof brain === "object" ? (brain as Record<string, unknown>) : {};
  const sections: string[] = [];

  const business: string[] = [];
  const push = (label: string, value: unknown): void => {
    const t = text(value);
    if (t) business.push(`${label}: ${t}`);
  };
  push("name", record.businessName);
  push("industry", record.industry);
  push("description", record.businessDescription);
  const place = [text(record.city), text(record.country)].filter(Boolean).join(", ");
  if (place) business.push(`location: ${place}`);
  push("pricing", record.pricingModel);
  push("goal", record.primaryGoalDescription);
  if (business.length > 0) sections.push(`Business: ${business.join(" | ")}`);

  const offerings = [...offeringList(record.products), ...offeringList(record.services)];
  if (offerings.length > 0) {
    sections.push(`Offers:\n${offerings.map((o) => `- ${o}`).join("\n")}`);
  }

  if (Array.isArray(record.audiences) && record.audiences.length > 0) {
    const lines = (record.audiences as unknown[])
      .map((a) => {
        if (a === null || typeof a !== "object") return null;
        const obj = a as Record<string, unknown>;
        const name = text(obj.name);
        if (!name) return null;
        const problems = listToText(obj.problems);
        return problems ? `${name} (problems: ${problems})` : name;
      })
      .filter((l): l is string => l !== null);
    if (lines.length > 0) {
      sections.push(`Customers already tracked (do NOT repeat these):\n${lines.map((l) => `- ${l}`).join("\n")}`);
    }
  }

  if (Array.isArray(record.competitors) && record.competitors.length > 0) {
    const lines = (record.competitors as unknown[])
      .map((c) => {
        if (c === null || typeof c !== "object") return null;
        const obj = c as Record<string, unknown>;
        const name = text(obj.name);
        if (!name) return null;
        const positioning = text(obj.positioning);
        return positioning ? `${name} (${positioning})` : name;
      })
      .filter((l): l is string => l !== null);
    if (lines.length > 0) {
      sections.push(`Rivals already tracked:\n${lines.map((l) => `- ${l}`).join("\n")}`);
    }
  }

  if (Array.isArray(record.brands) && record.brands.length > 0) {
    const lines = (record.brands as unknown[])
      .map((b) => {
        if (b === null || typeof b !== "object") return null;
        const obj = b as Record<string, unknown>;
        const name = text(obj.brandName);
        if (!name) return null;
        const positioning = text(obj.positioning);
        return positioning ? `${name} (${positioning})` : name;
      })
      .filter((l): l is string => l !== null);
    if (lines.length > 0) sections.push(`Brand voice already set: ${lines.join("; ")}`);
  }

  return sections.length > 0
    ? sections.join("\n\n")
    : "(nothing known yet — suggest for a generic small service business)";
}
