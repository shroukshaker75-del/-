import { z } from "zod";

// ─── Service ──────────────────────────────────────────────────────────────────

export const ServiceSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  name: z.string().min(1, "Service name is required").max(200),
  description: z.string().max(2000).nullable().optional(),
  price: z.coerce.number().nonnegative().nullable().optional(),
  benefits: z.array(z.string().max(500)).optional().nullable(),
  targetCustomer: z.string().max(500).nullable().optional(),
  location: z.string().max(300).nullable().optional(),
  availability: z.string().max(300).nullable().optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Service = z.infer<typeof ServiceSchema>;

// Input schema for create/update (no id/createdAt/updatedAt/businessBrainId)
export const ServiceInputSchema = z.object({
  name: z.string().min(1, "Service name is required").max(200),
  description: z.string().max(2000).optional().or(z.literal("")),
  price: z.coerce.number().nonnegative().optional(),
  benefits: z.array(z.string().max(500)).optional(),
  targetCustomer: z.string().max(500).optional().or(z.literal("")),
  location: z.string().max(300).optional().or(z.literal("")),
  availability: z.string().max(300).optional().or(z.literal("")),
});

export type ServiceInput = z.infer<typeof ServiceInputSchema>;

// ─── Client-side validation ──────────────────────────────────────────────────

/** The shape the form holds: every field is a raw string, as typed. */
export type ServiceFormValues = {
  name: string;
  description: string;
  price: string;
  benefits: string;
  targetCustomer: string;
  location: string;
  availability: string;
};

/** Field name -> first problem found. Absent key means the field is fine. */
export type ServiceFieldErrors = Partial<Record<keyof ServiceFormValues, string>>;

/**
 * Validate the form before the request leaves the browser.
 *
 * Runs the same `ServiceInputSchema` the API route uses, so a value that passes
 * here is accepted server-side. The reason this exists separately: the browser's
 * native `required`/`min` only covers a couple of rules, and a rejection that
 * only happens server-side reads as "the button does nothing" unless the page
 * renders the returned issues. Empty optional fields are dropped first, because
 * the form legitimately sends `""` where the schema wants the key absent.
 */
export function validateServiceForm(
  values: ServiceFormValues,
): ServiceFieldErrors {
  const errors: ServiceFieldErrors = {};

  const name = values.name.trim();
  if (name.length === 0) {
    errors.name = "Give the service a name.";
  } else if (name.length > 200) {
    errors.name = `Keep the name under 200 characters (currently ${name.length}).`;
  }

  const price = values.price.trim();
  if (price.length > 0) {
    const parsed = Number(price);
    if (!Number.isFinite(parsed)) {
      errors.price = "Price must be a number, for example 250 or 250.00.";
    } else if (parsed < 0) {
      errors.price = "Price cannot be negative.";
    } else if (parsed > 1_000_000_000) {
      errors.price = "That price looks too large. Check the decimal point.";
    }
  }

  const textLimits: [keyof ServiceFormValues, number, string][] = [
    ["description", 2000, "description"],
    ["targetCustomer", 500, "target customer"],
    ["location", 300, "location"],
    ["availability", 300, "availability"],
  ];
  for (const [field, max, label] of textLimits) {
    if (values[field].trim().length > max) {
      errors[field] = `Keep the ${label} under ${max} characters (currently ${values[field].trim().length}).`;
    }
  }

  const benefits = splitBenefits(values.benefits);
  benefits.forEach((benefit, index) => {
    if (benefit.length > 500) {
      errors.benefits = `Benefit ${index + 1} is over 500 characters. Shorten it or split it up.`;
    }
  });
  if (benefits.length > 25) {
    errors.benefits = `That is ${benefits.length} benefits. Keep it to 25 or fewer.`;
  }

  // Anything the per-field rules missed still has to satisfy the schema the
  // server enforces, so a form can never be blocked by a value the server
  // would have rejected anyway.
  const parsed = ServiceInputSchema.safeParse(toServiceInputCandidate(values));
  if (parsed.success) return errors;

  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (
      typeof field === "string" &&
      field in values &&
      errors[field as keyof ServiceFormValues] === undefined
    ) {
      errors[field as keyof ServiceFormValues] ??= issue.message;
    }
  }
  return errors;
}

/** Split the comma-separated benefits field the same way the payload builder does. */
export function splitBenefits(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Build the request body from form values, omitting fields left blank. */
export function toServiceInputCandidate(values: ServiceFormValues) {
  return {
    name: values.name.trim(),
    description: values.description.trim() || undefined,
    price: values.price.trim() ? Number(values.price) : undefined,
    benefits: splitBenefits(values.benefits),
    targetCustomer: values.targetCustomer.trim() || undefined,
    location: values.location.trim() || undefined,
    availability: values.availability.trim() || undefined,
  };
}
