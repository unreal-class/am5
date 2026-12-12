import { NextResponse } from "next/server";
import { autoAssignMatches } from "@/lib/server-matchmaker";
import { requireUser } from "@/lib/server-supabase";

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (!gate.ok) return NextResponse.json({ message: gate.message }, { status: gate.status });

  const body = await request.json().catch(() => ({}));
  const matchId = String(body.matchId ?? "");
  if (!matchId) return NextResponse.json({ message: "경기 ID가 필요합니다." }, { status: 400 });

  const { admin, profile, user } = gate;
  if (profile.role !== "admin") {
    const { data, error } = await admin.from("match_players").select("id")
      .eq("match_id", matchId).eq("member_id", user.id).maybeSingle();
    if (error) return NextResponse.json({ message: error.message }, { status: 400 });
    if (!data) return NextResponse.json({ message: "경기 참여자 또는 관리자만 충원할 수 있습니다." }, { status: 403 });
  }

  const { data: match, error } = await admin.from("matches").select("meeting_id").eq("id", matchId).maybeSingle();
  if (error || !match) {
    return NextResponse.json({ message: error?.message ?? "경기를 찾을 수 없습니다." }, { status: error ? 400 : 404 });
  }

  try {
    const [assignment] = await autoAssignMatches({
      admin, meetingId: match.meeting_id, currentUserId: user.id, vacancyMatchId: matchId
    });
    return NextResponse.json({ ok: true, filled: Boolean(assignment) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "대기자 충원에 실패했습니다.";
    return NextResponse.json({ message }, { status: 400 });
  }
}
