import type { SupabaseClient } from "@supabase/supabase-js";
import type { MatchPlayer } from "@/lib/models";

const PAGE_SIZE = 1000;

export async function loadMatchPlayers(client: SupabaseClient): Promise<MatchPlayer[]> {
  const players: MatchPlayer[] = [];
  let lastId: string | undefined;

  while (true) {
    const query = client.from("match_players").select("*").order("id", { ascending: true }).limit(PAGE_SIZE);
    const { data, error } = await (lastId ? query.gt("id", lastId) : query);
    if (error) throw new Error(error.message);

    const page = (data ?? []) as MatchPlayer[];
    players.push(...page);
    if (page.length < PAGE_SIZE) return players;
    lastId = page[page.length - 1].id;
  }
}
