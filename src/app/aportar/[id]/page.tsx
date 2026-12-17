import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { signedPhotoUrls, type SubmissionRow } from "@/lib/submissions";
import { SubmissionReview } from "@/components/SubmissionReview";

export const metadata: Metadata = { title: "Revisar aporte" };

export default async function ContributionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireRole(["admin", "collector", "researcher", "consumer"], `/aportar/${id}`);
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const { data } = await supabase.from("submissions").select("*, retailer:retailers(name)")
    .eq("id", id).eq("submitted_by", user.id).maybeSingle();
  if (!data) notFound();
  return <SubmissionReview s={data as SubmissionRow} photos={await signedPhotoUrls(supabase, id)} backTo="/aportar" />;
}
