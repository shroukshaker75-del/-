import { z } from "zod";

// ─── Product ──────────────────────────────────────────────────────────────────

export const ProductSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  businessBrainId: z.string().min(1),
  name: z.string().min(1, "Product name is required").max(200),
  description: z.string().max(2000).nullable().optional(),
  price: z.coerce.number().nonnegative().nullable().optional(),
  cost: z.coerce.number().nonnegative().nullable().optional(),
  margin: z.coerce.number().nullable().optional(),
  features: z.array(z.string().max(500)).optional().nullable(),
  benefits: z.array(z.string().max(500)).optional().nullable(),
  targetCustomer: z.string().max(500).nullable().optional(),
  images: z.array(z.string().max(2000)).optional().nullable(),
  videos: z.array(z.string().max(2000)).optional().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type Product = z.infer<typeof ProductSchema>;

// Input schema for create/update (no id/createdAt/updatedAt/businessBrainId)
export const ProductInputSchema = z.object({
  name: z.string().min(1, "Product name is required").max(200),
  description: z.string().max(2000).optional().or(z.literal("")),
  price: z.coerce.number().nonnegative().optional(),
  cost: z.coerce.number().nonnegative().optional(),
  margin: z.coerce.number().optional(),
  features: z.array(z.string().max(500)).optional(),
  benefits: z.array(z.string().max(500)).optional(),
  targetCustomer: z.string().max(500).optional().or(z.literal("")),
  images: z.array(z.string().max(2000)).optional(),
  videos: z.array(z.string().max(2000)).optional(),
});

export type ProductInput = z.infer<typeof ProductInputSchema>;
