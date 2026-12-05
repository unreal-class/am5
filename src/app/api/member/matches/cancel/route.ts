import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server-supabase";
import { autoAssignMatches } from "@/lib/server-matchmaker";

export async function POST(request: Request) {
  const gate = await requireUser(request);
  if (!gate.ok) return NextResponse.json({ message: gate.message }, { status: gate.status });

  const body = await request.json().catch(() => ({}));
  const matchId = String(body.matchId ?? "");
  if (!matchId) return NextResponse.json({ message: "경기 ID가 필요합니다." }, { status: 400 });

  const { data: participant, error: participantError } = await gate.admin.from("match_players")
    .select("id").eq("match_id", matchId).eq("member_id", gate.user.id).maybeSingle();
  if (participantError) return NextResponse.json({ message: participantError.message }, { status: 400 });
  if (!participant && gate.profile.role !== "admin") {
    return NextResponse.json({ message: "경기 참여자 또는 관리자만 배정을 취소할 수 있습니다." }, { status: 403 });
  }

  // Conditional deletion prevents a concurrent finish or result from being erased.
  const { data: match, error } = await gate.admin.from("matches").delete()
    .eq("id", matchId).in("status", ["scheduled", "in_progress"])
    .is("ended_at", null).is("team_a_score", null).is("team_b_score", null)
    .select("meeting_id").maybeSingle();
  if (error) return NextResponse.json({ message: error.message }, { status: 400 });
  if (!match) return NextResponse.json({ message: "취소할 수 없는 경기입니다. 화면을 새로고침해주세요." }, { status: 409 });

  try {
    const assignedMatches = await autoAssignMatches({ admin: gate.admin, meetingId: match.meeting_id, currentUserId: gate.user.id });
    return NextResponse.json({ ok: true, assignedMatches });
  } catch (error) {
    return NextResponse.json({ ok: true, assignedMatches: [], assignmentWarning: error instanceof Error ? error.message : "자동 재배정에 실패했습니다." });
  }
}
