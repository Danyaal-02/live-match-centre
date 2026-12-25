import { MatchCentreClient } from "@/components/match/MatchCentreClient";

export default async function MatchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchCentreClient matchId={id} />;
}
