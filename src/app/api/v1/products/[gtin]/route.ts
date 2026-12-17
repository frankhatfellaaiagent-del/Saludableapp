import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { checkGtin } from "@/lib/gtin";
import { getProductByGtin } from "@/lib/catalog";

/**
 * GET /api/v1/products/{gtin} — public, read-only product lookup.
 * Same data and assessment as the web page; intended for the future
 * native apps. Only published (verified or preliminary) records are visible (enforced by RLS).
 */
export async function GET(_: Request, { params }: { params: Promise<{ gtin: string }> }) {
  const check = checkGtin((await params).gtin);
  if (!check.ok) return NextResponse.json({ error: "invalid_gtin", reason: check.reason }, { status: 400 });
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "service_unavailable" }, { status: 503 });

  const product = await getProductByGtin(await createClient(), check.gtin);
  if (!product) return NextResponse.json({ error: "not_found", gtin: check.gtin }, { status: 404 });

  return NextResponse.json({
    gtin: check.gtin,
    product: product.summary,
    formulation: product.formulation,
    ingredients: product.ingredients.map((i) => ({ position: i.position, text: i.raw_text, percentage: i.percentage })),
    nutrition: product.nutrition,
    allergens: product.allergens,
    sources: product.sources,
    assessment: product.assessment,
    assessment_is_preliminary: product.methodologyStatus !== "approved" || !product.assessment.data_quality.verified,
  });
}
