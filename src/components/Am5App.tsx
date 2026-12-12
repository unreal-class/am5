"use client";

import {
  CalendarPlus,
  ChartNoAxesColumnIncreasing,
  CheckCircle2,
  ClipboardList,
  DoorOpen,
  FileText,
  Home,
  KeyRound,
  LayoutGrid,
  ListRestart,
  LogOut,
  Play,
  RotateCcw,
  Save,
  Shield,
  StopCircle,
  Trash2,
  Trophy,
  User,
  UserPlus,
  Users
} from "lucide-react";
import Image from "next/image";
import type { Session } from "@supabase/supabase-js";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import am5Logo from "@/am5_logo_transparent.png";
import { loginIdToEmail, normalizeLoginId } from "@/lib/auth-id";
import {
  currentMonthKey,
  currentYearKey,
  dateTimeKey,
  elapsedMinutes,
  formatDate,
  formatRate,
  formatTime,
  todayKey
} from "@/lib/date";
import {
  ADMIN_DISPLAY_NAME,
  DEFAULT_COURTS,
  DEFAULT_PASSWORD,
  RESET_PASSWORD,
  courtName,
  type Attendance,
  type Court,
  type Gender,
  type Match,
  type MatchPlayer,
  type Meeting,
  type Profile,
  type RankingScope,
  type Role,
  type Team
} from "@/lib/models";
import { buildStats, getRankings } from "@/lib/stats";
import { accumulatedWaitingMinutes } from "@/lib/scheduler";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import { buildWaitingMemberRows } from "@/lib/waiting-list";
import { loadMatchPlayers } from "@/lib/match-players";

type Tab = "today" | "results" | "records" | "ranking" | "me" | "admin" | "members" | "monitor" | "operations" | "test" | "courts";
type LivePage = "current" | "matches" | "players";
const livePageLabels: Record<LivePage, string> = { current: "현재 경기", matches: "오늘 경기 결과", players: "선수별 결과" };
type Draft = Pick<Profile, "display_name" | "phone" | "gender" | "role"> & { seed_win_rate: number | string };
type TestMatchStatus = "scheduled" | "in_progress" | "awaiting_result" | "finished";
type TestUser = {
  id: string;
  name: string;
  gender: Gender;
  present: boolean;
  enteredAt: string | null;
  leftAt: string | null;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  seedRate: number;
};

type TestMatch = {
  id: string;
  courtNumber: number;
  status: TestMatchStatus;
  teamA: string[];
  teamB: string[];
  assignedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  teamAScore: number | null;
  teamBScore: number | null;
  winnerTeam: Team | null;
};

type TestCourt = {
  courtNumber: number;
  match: TestMatch | null;
};

type PlayerMeetingResult = {
  memberId: string;
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  attendanceCount: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  attendanceMinutes: number | null;
  playingMinutes: number;
  waitingMinutes: number | null;
  matchResults: Array<{
    matchId: string;
    roundNumber: number;
    courtNumber: number;
    result: "승" | "무" | "패";
    score: string;
  }>;
};

const genderLabels: Record<Gender, string> = {
  male: "남성",
  female: "여성",
  other: "기타"
};

const roleLabels: Record<Role, string> = {
  member: "회원",
  admin: "관리자"
};

const scopeLabels: Record<RankingScope, string> = {
  all: "전체",
  month: "월간",
  year: "연간"
};

function isVisibleProfile(profile: Profile) {
  return profile.display_name !== ADMIN_DISPLAY_NAME;
}

function profileDisplayName(profile: Profile) {
  return isVisibleProfile(profile) ? profile.display_name : "운영 계정";
}

const TEST_COURTS = [1, 2, 3];
const TEST_NAMES = [
  "테스트 김민준",
  "테스트 이서연",
  "테스트 박지훈",
  "테스트 최하은",
  "테스트 정우진",
  "테스트 한소윤",
  "테스트 강도윤",
  "테스트 윤지아",
  "테스트 오현우",
  "테스트 임나연",
  "테스트 서준호",
  "테스트 문채원"
];

function classNames(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

function winnerLabel(winner: Team | null) {
  if (!winner) return "-";
  return winner === "A" ? "A팀" : "B팀";
}

function matchHasResult(match: Match) {
  return match.team_a_score !== null && match.team_b_score !== null;
}

function durationMinutes(milliseconds: number) {
  return Math.max(0, Math.round(milliseconds / 60000));
}

function formatDuration(minutes: number | null) {
  if (minutes === null) return "-";
  if (minutes < 60) return `${minutes}분`;

  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}시간 ${remainder}분` : `${hours}시간`;
}

function isAssignedInProgress(match: Match) {
  return !match.ended_at && (match.status === "scheduled" || match.status === "in_progress" || Boolean(match.started_at));
}

function matchStatusClass(match: Match) {
  return isAssignedInProgress(match) ? "in_progress" : match.status;
}

function matchResultLabel(match: Match) {
  const teamAScore = match.team_a_score;
  const teamBScore = match.team_b_score;
  if (teamAScore === null || teamBScore === null) return "결과 입력";
  if (teamAScore === teamBScore) return "무승부";
  const winner = match.winner_team ?? (teamAScore > teamBScore ? "A" : "B");
  return `${winnerLabel(winner)} 승`;
}

function testResultLabel(match: TestMatch) {
  if (match.teamAScore === null || match.teamBScore === null) return "결과 입력";
  if (match.teamAScore === match.teamBScore) return "무승부";
  return `${winnerLabel(match.winnerTeam)} 승`;
}

function statusLabel(status: Match["status"]) {
  if (status === "scheduled") return "예정";
  if (status === "in_progress") return "진행 중";
  return "종료";
}

function matchDisplayStatus(match: Match) {
  if (match.status === "finished" && matchHasResult(match)) return "종료";
  if (match.ended_at && !match.winner_team) return "결과 입력";
  if (isAssignedInProgress(match)) return "진행 중";
  return statusLabel(match.status);
}

function testMatchStatusLabel(status: TestMatchStatus) {
  if (status === "scheduled") return "배정됨";
  if (status === "in_progress") return "진행 중";
  if (status === "awaiting_result") return "결과 입력";
  return "종료";
}

function testUserRate(user: TestUser) {
  return user.games > 0 ? ((user.wins * 2 + user.draws) / (user.games * 2)) * 100 : user.seedRate;
}

function testCombinations<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  const [head, ...tail] = items;
  return [
    ...testCombinations(tail, size - 1).map((group) => [head, ...group]),
    ...testCombinations(tail, size)
  ];
}

function testTeamAverage(team: TestUser[]) {
  return team.reduce((sum, user) => sum + testUserRate(user), 0) / team.length;
}

function testIsMixed(team: TestUser[]) {
  return team.some((user) => user.gender === "female") && team.some((user) => user.gender === "male");
}

function makeTempUsers(startIndex: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const offset = startIndex + index;
    const name = TEST_NAMES[offset % TEST_NAMES.length];
    const number = offset + 1;

    return {
      id: `temp-${number}`,
      name: `${name} ${number}`,
      gender: offset % 2 === 0 ? "male" : "female",
      present: false,
      enteredAt: null,
      leftAt: null,
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      seedRate: 35 + ((offset * 7) % 45)
    } satisfies TestUser;
  });
}

function TestConsole({ showToast }: { showToast: (message: string) => void }) {
  const [testUsers, setTestUsers] = useState<TestUser[]>(() => makeTempUsers(0, 8));
  const [testCourts, setTestCourts] = useState<TestCourt[]>(() => TEST_COURTS.map((courtNumber) => ({ courtNumber, match: null })));
  const [matchSeq, setMatchSeq] = useState(1);
  const [scores, setScores] = useState<Record<string, { a: string; b: string }>>({});

  const userById = useMemo(() => new Map(testUsers.map((user) => [user.id, user])), [testUsers]);
  const activePlayerIds = useMemo(() => {
    const ids = new Set<string>();
    testCourts.forEach((court) => {
      if (!court.match || court.match.status === "finished") return;
      [...court.match.teamA, ...court.match.teamB].forEach((id) => ids.add(id));
    });
    return ids;
  }, [testCourts]);
  const presentCount = testUsers.filter((user) => user.present).length;
  const availableCount = testUsers.filter((user) => user.present && !activePlayerIds.has(user.id)).length;

  function names(ids: string[]) {
    return ids.map((id) => userById.get(id)?.name ?? "알 수 없음").join(" · ");
  }

  function addTempUsers(count: number) {
    setTestUsers((users) => [...users, ...makeTempUsers(users.length, count)]);
    showToast(`임시 사용자 ${count}명을 추가했습니다.`);
  }

  function setAllPresent() {
    const now = new Date().toISOString();
    setTestUsers((users) =>
      users.map((user) => ({
        ...user,
        present: true,
        enteredAt: user.enteredAt ?? now,
        leftAt: null
      }))
    );
    showToast("모든 임시 사용자를 입장 처리했습니다.");
  }

  function togglePresence(userId: string) {
    if (activePlayerIds.has(userId)) {
      showToast("경기 중인 사용자는 퇴장 처리할 수 없습니다.");
      return;
    }

    const now = new Date().toISOString();
    setTestUsers((users) =>
      users.map((user) => {
        if (user.id !== userId) return user;
        return {
          ...user,
          present: !user.present,
          enteredAt: user.present ? user.enteredAt : now,
          leftAt: user.present ? now : null
        };
      })
    );
  }

  function clearTest() {
    setTestUsers(makeTempUsers(0, 8));
    setTestCourts(TEST_COURTS.map((courtNumber) => ({ courtNumber, match: null })));
    setMatchSeq(1);
    setScores({});
    showToast("테스트 콘솔을 초기화했습니다.");
  }

  function bestPairing(group: TestUser[]) {
    const pairings: Array<[TestUser[], TestUser[]]> = [
      [
        [group[0], group[1]],
        [group[2], group[3]]
      ],
      [
        [group[0], group[2]],
        [group[1], group[3]]
      ],
      [
        [group[0], group[3]],
        [group[1], group[2]]
      ]
    ];

    return pairings
      .map(([teamA, teamB]) => {
        const balanceGap = Math.abs(testTeamAverage(teamA) - testTeamAverage(teamB));
        const hasWomen = [...teamA, ...teamB].some((user) => user.gender === "female");
        const mixedPenalty = hasWomen ? (testIsMixed(teamA) ? 0 : 8) + (testIsMixed(teamB) ? 0 : 8) : 0;

        return {
          teamA,
          teamB,
          balanceGap,
          score: balanceGap + mixedPenalty
        };
      })
      .sort((a, b) => a.score - b.score)[0];
  }

  function assignCourt(courtNumber: number) {
    const targetCourt = testCourts.find((court) => court.courtNumber === courtNumber);
    if (targetCourt?.match && targetCourt.match.status !== "finished") {
      showToast("이 코트는 아직 경기가 끝나지 않았습니다.");
      return;
    }

    const eligible = testUsers
      .filter((user) => user.present)
      .filter((user) => !activePlayerIds.has(user.id))
      .sort((a, b) => {
        if (a.games !== b.games) return a.games - b.games;
        if (testUserRate(a) !== testUserRate(b)) return testUserRate(a) - testUserRate(b);
        return a.name.localeCompare(b.name, "ko");
      });

    if (eligible.length < 4) {
      showToast("입장 중이고 대기 중인 사용자가 4명 이상 필요합니다.");
      return;
    }

    const candidates = testCombinations(eligible.slice(0, 12), 4)
      .map((group) => {
        const pairing = bestPairing(group);
        const fairness = group.reduce((sum, user) => sum + user.games, 0) * 50;

        return {
          group,
          pairing,
          score: fairness + pairing.score
        };
      })
      .sort((a, b) => a.score - b.score);

    const best = candidates[0];
    if (!best) return;

    const match: TestMatch = {
      id: `test-match-${matchSeq}`,
      courtNumber,
      status: "scheduled",
      teamA: best.pairing.teamA.map((user) => user.id),
      teamB: best.pairing.teamB.map((user) => user.id),
      assignedAt: new Date().toISOString(),
      startedAt: null,
      endedAt: null,
      teamAScore: null,
      teamBScore: null,
      winnerTeam: null
    };

    setMatchSeq((seq) => seq + 1);
    setScores((rows) => ({ ...rows, [match.id]: { a: "", b: "" } }));
    setTestCourts((courts) => courts.map((court) => (court.courtNumber === courtNumber ? { ...court, match } : court)));
    showToast(`코트 ${courtName(courtNumber)}에 테스트 경기를 배정했습니다.`);
  }

  function startTestMatch(matchId: string) {
    setTestCourts((courts) =>
      courts.map((court) =>
        court.match?.id === matchId
          ? {
              ...court,
              match: {
                ...court.match,
                status: "in_progress",
                startedAt: court.match.startedAt ?? new Date().toISOString()
              }
            }
          : court
      )
    );
  }

  function finishTestMatch(matchId: string) {
    setTestCourts((courts) =>
      courts.map((court) =>
        court.match?.id === matchId
          ? {
              ...court,
              match: {
                ...court.match,
                status: "awaiting_result",
                endedAt: court.match.endedAt ?? new Date().toISOString()
              }
            }
          : court
      )
    );
  }

  function saveTestResult(match: TestMatch) {
    const score = scores[match.id] ?? { a: "", b: "" };
    const teamAScore = Number(score.a);
    const teamBScore = Number(score.b);

    if (!Number.isFinite(teamAScore) || !Number.isFinite(teamBScore) || teamAScore < 0 || teamBScore < 0) {
      showToast("0 이상의 점수를 입력해주세요.");
      return;
    }

    const winnerTeam = teamAScore === teamBScore ? null : teamAScore > teamBScore ? "A" : "B";
    const winnerIds = winnerTeam === "A" ? match.teamA : winnerTeam === "B" ? match.teamB : [];
    const loserIds = winnerTeam === "A" ? match.teamB : winnerTeam === "B" ? match.teamA : [];
    const winnerSet = new Set(winnerIds);
    const loserSet = new Set(loserIds);
    const playerSet = new Set([...match.teamA, ...match.teamB]);

    setTestUsers((users) =>
      users.map((user) => {
        if (!winnerTeam && playerSet.has(user.id)) {
          return { ...user, games: user.games + 1, draws: user.draws + 1 };
        }
        if (winnerSet.has(user.id)) {
          return { ...user, games: user.games + 1, wins: user.wins + 1 };
        }
        if (loserSet.has(user.id)) {
          return { ...user, games: user.games + 1, losses: user.losses + 1 };
        }
        return user;
      })
    );

    setTestCourts((courts) =>
      courts.map((court) =>
        court.match?.id === match.id
          ? {
              ...court,
              match: {
                ...court.match,
                status: "finished",
                teamAScore,
                teamBScore,
                winnerTeam
              }
            }
          : court
      )
    );
    showToast("테스트 경기 결과를 저장했습니다.");
  }

  function clearCourt(courtNumber: number) {
    setTestCourts((courts) => courts.map((court) => (court.courtNumber === courtNumber ? { ...court, match: null } : court)));
  }

  return (
    <div className="screen">
      <section className="hero-panel">
        <div>
          <p className="eyebrow">관리자 테스트</p>
          <h1>3코트 시뮬레이션</h1>
        </div>
        <span className="attendance-badge active">입장 {presentCount}</span>
      </section>

      <section className="test-toolbar">
        <button className="full-button primary" type="button" onClick={() => addTempUsers(4)}>
          <UserPlus size={18} />
          임시 4명 추가
        </button>
        <button className="full-button" type="button" onClick={setAllPresent}>
          <CheckCircle2 size={18} />
          전체 입장
        </button>
        <button className="full-button danger" type="button" onClick={clearTest}>
          <RotateCcw size={18} />
          초기화
        </button>
      </section>

      <section className="summary-grid">
        <div className="metric">
          <span>임시 사용자</span>
          <strong>{testUsers.length}</strong>
        </div>
        <div className="metric">
          <span>대기 가능</span>
          <strong>{availableCount}</strong>
        </div>
        <div className="metric">
          <span>코트</span>
          <strong>3</strong>
        </div>
      </section>

      <section className="panel">
        <div className="section-head">
          <h2>임시 사용자 입퇴장</h2>
          <span className="count-chip">{availableCount}명 대기</span>
        </div>
        <div className="test-user-grid">
          {testUsers.map((user) => {
            const inActiveMatch = activePlayerIds.has(user.id);
            return (
              <article className={classNames("test-user-card", user.present && "present")} key={user.id}>
                <div>
                  <strong>{user.name}</strong>
                  <small>
                    {genderLabels[user.gender]} · {user.games}전 {user.wins}승 {user.draws}무 {user.losses}패 · {formatRate(testUserRate(user))}
                  </small>
                  <small>{user.present ? `입장 ${formatTime(user.enteredAt)}` : user.leftAt ? `퇴장 ${formatTime(user.leftAt)}` : "미입장"}</small>
                </div>
                <button
                  className={classNames("small-button", user.present ? "danger" : "primary")}
                  disabled={inActiveMatch}
                  type="button"
                  onClick={() => togglePresence(user.id)}
                >
                  {user.present ? <DoorOpen size={16} /> : <CheckCircle2 size={16} />}
                  {user.present ? "퇴장" : "입장"}
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="test-court-grid">
        {testCourts.map((court) => {
          const match = court.match;
          const score = match ? scores[match.id] ?? { a: "", b: "" } : { a: "", b: "" };
          const minutes = match ? elapsedMinutes(match.startedAt, match.endedAt) : null;

          return (
            <article className="test-court-card" key={court.courtNumber}>
              <div className="match-head">
                <div>
                  <p className="eyebrow">코트 {courtName(court.courtNumber)}</p>
                  <h2>{match ? testMatchStatusLabel(match.status) : "비어 있음"}</h2>
                </div>
                <button
                  className="small-button primary"
                  disabled={Boolean(match && match.status !== "finished")}
                  type="button"
                  onClick={() => assignCourt(court.courtNumber)}
                >
                  <Users size={16} />
                  경기 배정
                </button>
              </div>

              {match ? (
                <>
                  <div className="teams">
                    <div className="team-row">
                      <span className="team-label">A</span>
                      <strong className="team-name">{names(match.teamA)}</strong>
                    </div>
                    <div className="team-row">
                      <span className="team-label">B</span>
                      <strong className="team-name">{names(match.teamB)}</strong>
                    </div>
                  </div>

                  <div className="match-meta">
                    <span>배정 {formatTime(match.assignedAt)}</span>
                    <span>시작 {formatTime(match.startedAt)}</span>
                    <span>종료 {formatTime(match.endedAt)}</span>
                    <span>{minutes === null ? "소요 -" : `${minutes}분`}</span>
                  </div>

                  {match.status === "scheduled" && (
                    <button className="full-button primary" type="button" onClick={() => startTestMatch(match.id)}>
                      <Play size={18} />
                      경기 시작
                    </button>
                  )}

                  {match.status === "in_progress" && (
                    <button className="full-button" type="button" onClick={() => finishTestMatch(match.id)}>
                      <StopCircle size={18} />
                      경기 종료
                    </button>
                  )}

                  {match.status === "awaiting_result" && (
                    <form
                      className="score-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        saveTestResult(match);
                      }}
                    >
                      <label>
                        A팀
                        <input
                          inputMode="numeric"
                          min={0}
                          required
                          type="number"
                          value={score.a}
                          onChange={(event) =>
                            setScores((rows) => ({ ...rows, [match.id]: { ...score, a: event.target.value } }))
                          }
                        />
                      </label>
                      <label>
                        B팀
                        <input
                          inputMode="numeric"
                          min={0}
                          required
                          type="number"
                          value={score.b}
                          onChange={(event) =>
                            setScores((rows) => ({ ...rows, [match.id]: { ...score, b: event.target.value } }))
                          }
                        />
                      </label>
                      <button className="icon-button primary" title="테스트 결과 저장" type="submit">
                        <Save size={18} />
                      </button>
                    </form>
                  )}

                  {match.status === "finished" && (
                    <>
                      <div className="score-line">
                        <strong>
                          {match.teamAScore} : {match.teamBScore}
                        </strong>
                        <span>{testResultLabel(match)}</span>
                      </div>
                      <button className="full-button" type="button" onClick={() => clearCourt(court.courtNumber)}>
                        코트 비우기
                      </button>
                    </>
                  )}
                </>
              ) : (
                <p className="empty">현재 입장해 있고 다른 코트에 배정되지 않은 사용자 4명을 자동으로 고릅니다.</p>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}

function CourtManagement({
  courts,
  busy,
  tableReady,
  onStartRental,
  onEndRental
}: {
  courts: Court[];
  busy: boolean;
  tableReady: boolean;
  onStartRental: (court: Court) => Promise<void>;
  onEndRental: (court: Court) => Promise<void>;
}) {
  const courtRows = DEFAULT_COURTS.map((defaultCourt) => {
    const stored = courts.find((court) => court.court_number === defaultCourt.court_number);

    return (
      stored ?? {
        court_number: defaultCourt.court_number,
        court_name: defaultCourt.court_name,
        is_available: false,
        rental_started_at: null,
        rental_ended_at: null,
        updated_at: new Date(0).toISOString()
      }
    );
  });
  const availableCount = courtRows.filter((court) => court.is_available).length;

  return (
    <div className="screen">
      <section className="hero-panel">
        <div>
          <p className="eyebrow">관리자</p>
          <h1>가용 코트 관리</h1>
        </div>
        <span className={classNames("attendance-badge", availableCount > 0 && "active")}>가용 {availableCount}/3</span>
      </section>

      <section className="summary-grid">
        <div className="metric">
          <span>총 코트</span>
          <strong>3</strong>
        </div>
        <div className="metric">
          <span>가용</span>
          <strong>{availableCount}</strong>
        </div>
        <div className="metric">
          <span>사용 불가</span>
          <strong>{3 - availableCount}</strong>
        </div>
      </section>

      <section className="court-grid">
        {courtRows.map((court) => (
          <article className={classNames("court-card", court.is_available && "available")} key={court.court_number}>
            <div className="match-head">
              <div>
                <p className="eyebrow">코트 {courtName(court.court_number)}</p>
                <h2>{court.is_available ? "가용 중" : "사용 불가"}</h2>
              </div>
              <span className={classNames("status-pill", court.is_available ? "finished" : "scheduled")}>
                {court.is_available ? "가용" : "불가"}
              </span>
            </div>

            <div className="court-time-list">
              <div>
                <span>대여 시작</span>
                <strong>{formatTime(court.rental_started_at)}</strong>
              </div>
              <div>
                <span>대여 종료</span>
                <strong>{formatTime(court.rental_ended_at)}</strong>
              </div>
            </div>

            <div className="match-actions">
              <button className="small-button primary" disabled={busy || !tableReady || court.is_available} type="button" onClick={() => onStartRental(court)}>
                <Play size={16} />
                대여 시작
              </button>
              <button className="small-button danger" disabled={busy || !tableReady || !court.is_available} type="button" onClick={() => onEndRental(court)}>
                <StopCircle size={16} />
                대여 종료
              </button>
            </div>
          </article>
        ))}
      </section>

      <p className="helper-text">
        {tableReady
          ? "대여 시작한 코트만 실제 대진 생성 대상에 포함됩니다."
          : "Supabase SQL Editor에서 supabase/schema.sql을 다시 실행해 courts 테이블을 추가해주세요."}
      </p>
    </div>
  );
}

function ResultForm({
  match,
  onSave,
  disabled
}: {
  match: Match;
  onSave: (match: Match, teamAScore: number, teamBScore: number) => Promise<void>;
  disabled: boolean;
}) {
  const [teamAScore, setTeamAScore] = useState(match.team_a_score?.toString() ?? "");
  const [teamBScore, setTeamBScore] = useState(match.team_b_score?.toString() ?? "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await onSave(match, Number(teamAScore), Number(teamBScore));
  }

  return (
    <form className="score-form" onSubmit={submit}>
      <label>
        A팀
        <input
          inputMode="numeric"
          min={0}
          required
          type="number"
          value={teamAScore}
          onChange={(event) => setTeamAScore(event.target.value)}
        />
      </label>
      <label>
        B팀
        <input
          inputMode="numeric"
          min={0}
          required
          type="number"
          value={teamBScore}
          onChange={(event) => setTeamBScore(event.target.value)}
        />
      </label>
      <button className="icon-button primary" disabled={disabled} title="결과 저장" type="submit">
        <Save size={18} />
      </button>
    </form>
  );
}

function AuthScreen({
  onLoginComplete
}: {
  onLoginComplete: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState<Gender>("male");
  const [registerLoginId, setRegisterLoginId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!hasSupabaseConfig) return;

    fetch("/api/system/ensure-admin", { method: "POST" }).catch(() => {
      setMessage("관리자 자동 생성에 실패했습니다. Supabase 설정을 확인해주세요.");
    });
  }, []);

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    const { error } = await supabase.auth.signInWithPassword({
      email: loginIdToEmail(loginId),
      password
    });

    if (error) {
      setMessage("아이디 또는 비밀번호를 확인해주세요.");
      setBusy(false);
      return;
    }

    await onLoginComplete();
    setBusy(false);
  }

  async function submitRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    const effectiveLoginId = normalizeLoginId(registerLoginId || displayName);
    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        displayName,
        phone,
        gender,
        loginId: effectiveLoginId
      })
    });
    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      setMessage(body.message ?? "회원가입에 실패했습니다.");
      setBusy(false);
      return;
    }

    const { error } = await supabase.auth.signInWithPassword({
      email: loginIdToEmail(effectiveLoginId),
      password: DEFAULT_PASSWORD
    });

    if (error) {
      setMessage("회원가입이 완료되었습니다. 기본 비밀번호로 로그인해주세요.");
      setMode("login");
      setLoginId(effectiveLoginId);
      setPassword("");
      setBusy(false);
      return;
    }

    await onLoginComplete();
    setBusy(false);
  }

  if (!hasSupabaseConfig) {
    return (
      <main className="auth-layout">
        <section className="auth-card">
          <div className="brand-mark">AM5</div>
          <h1>환경 변수 필요</h1>
          <p className="muted">`.env.local`에 Supabase URL과 key를 설정하면 앱이 연결됩니다.</p>
          <div className="setup-list">
            <code>NEXT_PUBLIC_SUPABASE_URL</code>
            <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>
            <code>SUPABASE_SERVICE_ROLE_KEY</code>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-layout">
      <section className="auth-card">
        <div className="brand-row">
          <Image className="auth-logo" src={am5Logo} alt="AM5 Tennis Club" priority />
          <div>
            <div className="brand-title-row">
              <h1>경기 관리</h1>
              <span className="environment-badge">PRODUCTION {process.env.NEXT_PUBLIC_LAST_COMMIT_DATE ?? "unknown"}</span>
            </div>
            <p className="muted">테니스 모임 운영</p>
          </div>
        </div>

        <div className="segmented">
          <button className={mode === "login" ? "active" : ""} type="button" onClick={() => setMode("login")}>
            로그인
          </button>
          <button className={mode === "register" ? "active" : ""} type="button" onClick={() => setMode("register")}>
            회원가입
          </button>
        </div>

        {mode === "login" ? (
          <form className="stack-form" onSubmit={submitLogin}>
            <label>
              로그인 아이디
              <input autoComplete="username" required value={loginId} onChange={(event) => setLoginId(event.target.value)} />
            </label>
            <label>
              비밀번호
              <input
                autoComplete="current-password"
                required
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <button className="full-button primary" disabled={busy} type="submit">
              <KeyRound size={18} />
              로그인
            </button>
          </form>
        ) : (
          <form className="stack-form" onSubmit={submitRegister}>
            <label>
              이름
              <input required value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            </label>
            <label>
              전화번호
              <input inputMode="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} />
            </label>
            <label>
              로그인 아이디
              <input
                placeholder={displayName || "이름"}
                value={registerLoginId}
                onChange={(event) => setRegisterLoginId(event.target.value)}
              />
            </label>
            <label>
              성별
              <select value={gender} onChange={(event) => setGender(event.target.value as Gender)}>
                <option value="male">남성</option>
                <option value="female">여성</option>
                <option value="other">기타</option>
              </select>
            </label>
            <button className="full-button primary" disabled={busy} type="submit">
              <UserPlus size={18} />
              가입
            </button>
          </form>
        )}

        {message && <p className="form-message">{message}</p>}
      </section>
    </main>
  );
}

function PasswordChangeScreen({
  profile,
  onChanged
}: {
  profile: Profile;
  onChanged: () => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (password.length < 6) {
      setMessage("비밀번호는 6자 이상으로 입력해주세요.");
      return;
    }

    if (password !== confirmPassword) {
      setMessage("비밀번호가 서로 다릅니다.");
      return;
    }

    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });

    if (error) {
      setMessage(error.message);
      setBusy(false);
      return;
    }

    await supabase.from("profiles").update({ must_change_password: false }).eq("id", profile.id);
    await onChanged();
    setBusy(false);
  }

  return (
    <main className="auth-layout">
      <section className="auth-card">
        <div className="brand-row">
          <div className="brand-mark">AM5</div>
          <div>
            <h1>비밀번호 변경</h1>
            <p className="muted">{profileDisplayName(profile)}</p>
          </div>
        </div>
        <form className="stack-form" onSubmit={submit}>
          <label>
            새 비밀번호
            <input autoComplete="new-password" required type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <label>
            새 비밀번호 확인
            <input
              autoComplete="new-password"
              required
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>
          <button className="full-button primary" disabled={busy} type="submit">
            <Save size={18} />
            저장
          </button>
        </form>
        {message && <p className="form-message">{message}</p>}
      </section>
    </main>
  );
}

export function Am5App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [attendances, setAttendances] = useState<Attendance[]>([]);
  const [courts, setCourts] = useState<Court[]>(
    DEFAULT_COURTS.map((court) => ({
      court_number: court.court_number,
      court_name: court.court_name,
      is_available: false,
      rental_started_at: null,
      rental_ended_at: null,
      updated_at: new Date(0).toISOString()
    }))
  );
  const [courtTableReady, setCourtTableReady] = useState(true);
  const [matches, setMatches] = useState<Match[]>([]);
  const [matchPlayers, setMatchPlayers] = useState<MatchPlayer[]>([]);
  const [tab, setTab] = useState<Tab>("today");
  const [livePage, setLivePage] = useState<LivePage>("current");
  const [resultMeetingId, setResultMeetingId] = useState("");
  const [rankingScope, setRankingScope] = useState<RankingScope>("month");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [memberDrafts, setMemberDrafts] = useState<Record<string, Draft>>({});
  const [waitingClock, setWaitingClock] = useState(0);
  const pollingInFlightRef = useRef(false);
  const [newMemberDraft, setNewMemberDraft] = useState<{
    displayName: string;
    phone: string;
    gender: Gender;
    seedWinRate: number | string;
  }>({
    displayName: "",
    phone: "",
    gender: "male" as Gender,
    seedWinRate: 50
  });

  const today = todayKey();
  const todayMeeting = useMemo(() => meetings.find((meeting) => meeting.meeting_date === today) ?? null, [meetings, today]);
  const profileById = useMemo(() => new Map(profiles.map((row) => [row.id, row])), [profiles]);
  const visibleProfiles = useMemo(() => profiles.filter(isVisibleProfile), [profiles]);
  const visibleProfileIds = useMemo(() => new Set(visibleProfiles.map((row) => row.id)), [visibleProfiles]);
  const regularProfiles = useMemo(() => visibleProfiles.filter((row) => !row.is_guest), [visibleProfiles]);

  const todayAttendances = useMemo(
    () => attendances.filter((attendance) => attendance.meeting_id === todayMeeting?.id),
    [attendances, todayMeeting?.id]
  );
  const todayActiveAttendanceByMemberId = useMemo(
    () =>
      new Map(
        todayAttendances
          .filter((attendance) => visibleProfileIds.has(attendance.member_id))
          .filter((attendance) => !attendance.checked_out_at)
          .map((attendance) => [attendance.member_id, attendance])
      ),
    [todayAttendances, visibleProfileIds]
  );
  const todayLatestAttendanceByMemberId = useMemo(() => {
    const latest = new Map<string, Attendance>();
    const sorted = [...todayAttendances].sort(
      (a, b) => new Date(b.checked_in_at).getTime() - new Date(a.checked_in_at).getTime()
    );

    sorted.forEach((attendance) => {
      if (!latest.has(attendance.member_id)) {
        latest.set(attendance.member_id, attendance);
      }
    });

    return latest;
  }, [todayAttendances]);
  const memberManagementProfiles = useMemo(() => {
    const todayGuestIds = new Set(todayAttendances.map((attendance) => attendance.member_id));
    return visibleProfiles.filter((row) => !row.is_guest || todayGuestIds.has(row.id) || dateTimeKey(row.created_at) === today);
  }, [today, todayAttendances, visibleProfiles]);
  const memberManagementMembers = useMemo(
    () => memberManagementProfiles.filter((row) => !row.is_guest),
    [memberManagementProfiles]
  );
  const memberManagementGuests = useMemo(
    () => memberManagementProfiles.filter((row) => row.is_guest),
    [memberManagementProfiles]
  );
  const todayMatches = useMemo(
    () =>
      matches
        .filter((match) => match.meeting_id === todayMeeting?.id)
        .sort((a, b) => a.round_number - b.round_number || a.court_number - b.court_number),
    [matches, todayMeeting?.id]
  );
  const myAttendance = useMemo(
    () => todayAttendances.find((attendance) => attendance.member_id === profile?.id && !attendance.checked_out_at) ?? null,
    [profile?.id, todayAttendances]
  );
  const isPresent = Boolean(myAttendance && !myAttendance.checked_out_at);

  const statsAll = useMemo(() => buildStats(visibleProfiles, meetings, matches, matchPlayers, "all"), [visibleProfiles, meetings, matches, matchPlayers]);
  const myStatsAll = profile ? statsAll.get(profile.id) : null;
  const myStatsMonth = useMemo(
    () => (profile ? buildStats(visibleProfiles, meetings, matches, matchPlayers, "month").get(profile.id) : null),
    [profile, visibleProfiles, meetings, matches, matchPlayers]
  );
  const myStatsYear = useMemo(
    () => (profile ? buildStats(visibleProfiles, meetings, matches, matchPlayers, "year").get(profile.id) : null),
    [profile, visibleProfiles, meetings, matches, matchPlayers]
  );
  const rankingRows = useMemo(
    () => getRankings(regularProfiles, meetings, matches, matchPlayers, rankingScope),
    [regularProfiles, meetings, matches, matchPlayers, rankingScope]
  );
  const meetingDateById = useMemo(() => new Map(meetings.map((meeting) => [meeting.id, meeting.meeting_date])), [meetings]);
  const pastMeetings = useMemo(
    () => meetings.filter((meeting) => meeting.meeting_date < today)
      .sort((a, b) => b.meeting_date.localeCompare(a.meeting_date)),
    [meetings, today]
  );
  const selectedPastMeetingId = pastMeetings.some((meeting) => meeting.id === resultMeetingId)
    ? resultMeetingId
    : pastMeetings[0]?.id ?? "";
  const selectedResultMeetingId = tab === "results" ? todayMeeting?.id ?? "" : selectedPastMeetingId;
  const todayPendingMatches = todayMatches.filter(
    (match) => match.status !== "finished" || match.team_a_score === null || match.team_b_score === null
  );
  const resultMatches = useMemo(
    () =>
      matches
        .filter((match) => match.meeting_id === selectedResultMeetingId)
        .filter((match) => match.status === "finished")
        .filter((match) => match.team_a_score !== null && match.team_b_score !== null)
        .sort((a, b) => a.round_number - b.round_number || a.court_number - b.court_number),
    [matches, selectedResultMeetingId]
  );
  const playerMeetingResults = useMemo<PlayerMeetingResult[]>(() => {
    const selectedMatchById = new Map(resultMatches.map((match) => [match.id, match]));
    const playersByMemberId = new Map<string, MatchPlayer[]>();

    matchPlayers.forEach((player) => {
      if (!selectedMatchById.has(player.match_id)) return;
      const rows = playersByMemberId.get(player.member_id) ?? [];
      rows.push(player);
      playersByMemberId.set(player.member_id, rows);
    });

    const selectedAttendances = attendances.filter((attendance) => attendance.meeting_id === selectedResultMeetingId);
    return [...playersByMemberId.entries()]
      .map(([memberId, playerRows]) => {
        const memberMatches = playerRows
          .map((player) => ({ player, match: selectedMatchById.get(player.match_id) }))
          .filter((row): row is { player: MatchPlayer; match: Match } => Boolean(row.match))
          .sort((a, b) => {
            const left = new Date(a.match.started_at ?? a.match.created_at).getTime();
            const right = new Date(b.match.started_at ?? b.match.created_at).getTime();
            return left - right;
          });
        const memberAttendances = selectedAttendances
          .filter((attendance) => attendance.member_id === memberId)
          .sort((a, b) => a.checked_in_at.localeCompare(b.checked_in_at));
        const matchResults = memberMatches.map(({ player, match }) => {
          const isDraw = match.team_a_score === match.team_b_score;
          const winner = isDraw
            ? null
            : match.winner_team ?? ((match.team_a_score ?? 0) > (match.team_b_score ?? 0) ? "A" : "B");

          return {
            matchId: match.id,
            roundNumber: match.round_number,
            courtNumber: match.court_number,
            result: (isDraw ? "무" : player.team === winner ? "승" : "패") as "승" | "무" | "패",
            score:
              player.team === "A"
                ? `${match.team_a_score} : ${match.team_b_score}`
                : `${match.team_b_score} : ${match.team_a_score}`
          };
        });
        const wins = matchResults.filter((row) => row.result === "승").length;
        const draws = matchResults.filter((row) => row.result === "무").length;
        const losses = matchResults.filter((row) => row.result === "패").length;
        const playingMilliseconds = memberMatches.reduce((sum, { match }) => {
          if (!match.started_at || !match.ended_at) return sum;
          return sum + Math.max(0, new Date(match.ended_at).getTime() - new Date(match.started_at).getTime());
        }, 0);
        const lastMatchStartedAt = memberMatches.reduce(
          (latest, { match }) => Math.max(latest, new Date(match.started_at ?? match.created_at).getTime()),
          0
        );
        const lastMatchEndedAt = memberMatches.at(-1)?.match.ended_at ?? null;
        const firstCheckedInAt = memberAttendances[0]?.checked_in_at ?? null;
        const attendanceMilliseconds =
          firstCheckedInAt && lastMatchEndedAt
            ? Math.max(0, new Date(lastMatchEndedAt).getTime() - new Date(firstCheckedInAt).getTime())
            : null;
        const attendanceBeforeLastMatch = memberAttendances.reduce((sum, attendance) => {
          const startedAt = new Date(attendance.checked_in_at).getTime();
          const endedAt = Math.min(
            lastMatchStartedAt,
            attendance.checked_out_at ? new Date(attendance.checked_out_at).getTime() : lastMatchStartedAt
          );
          return sum + Math.max(0, endedAt - startedAt);
        }, 0);
        const playBeforeLastMatch = memberMatches.reduce((sum, { match }) => {
          if (!match.started_at || !match.ended_at) return sum;
          const startedAt = new Date(match.started_at).getTime();
          if (startedAt >= lastMatchStartedAt) return sum;
          const endedAt = Math.min(lastMatchStartedAt, new Date(match.ended_at).getTime());
          return sum + Math.max(0, endedAt - startedAt);
        }, 0);

        return {
          memberId,
          name: profileById.get(memberId)?.display_name ?? "알 수 없음",
          games: memberMatches.length,
          wins,
          draws,
          losses,
          points: wins * 2 + draws,
          attendanceCount: memberAttendances.length,
          checkedInAt: firstCheckedInAt,
          checkedOutAt: lastMatchEndedAt,
          attendanceMinutes: attendanceMilliseconds === null ? null : durationMinutes(attendanceMilliseconds),
          playingMinutes: durationMinutes(playingMilliseconds),
          waitingMinutes: memberAttendances.length
            ? durationMinutes(Math.max(0, attendanceBeforeLastMatch - playBeforeLastMatch))
            : null,
          matchResults
        };
      })
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.games !== a.games) return b.games - a.games;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return a.name.localeCompare(b.name, "ko");
      });
  }, [attendances, matchPlayers, profileById, resultMatches, selectedResultMeetingId]);
  const allFinishedMatches = useMemo(
    () =>
      matches
        .filter((match) => match.status === "finished")
        .filter((match) => match.team_a_score !== null && match.team_b_score !== null),
    [matches]
  );

  const myMatchIds = useMemo(
    () => new Set(matchPlayers.filter((row) => row.member_id === profile?.id).map((row) => row.match_id)),
    [matchPlayers, profile?.id]
  );
  const todayGameCountByMemberId = useMemo(() => {
    const counts = new Map<string, number>();
    const todayMatchIds = new Set(todayMatches.map((match) => match.id));

    matchPlayers.forEach((player) => {
      if (!todayMatchIds.has(player.match_id)) return;
      counts.set(player.member_id, (counts.get(player.member_id) ?? 0) + 1);
    });

    return counts;
  }, [todayMatches, matchPlayers]);
  const myCurrentMatch = useMemo(
    () => todayMatches.find((match) => myMatchIds.has(match.id) && match.status === "in_progress") ?? null,
    [todayMatches, myMatchIds]
  );
  const myNextMatch = useMemo(
    () => todayMatches.find((match) => myMatchIds.has(match.id) && match.status === "scheduled") ?? null,
    [todayMatches, myMatchIds]
  );
  const myResultPendingMatch = useMemo(
    () =>
      todayMatches.find(
        (match) =>
          myMatchIds.has(match.id) &&
          Boolean(match.ended_at) &&
          match.team_a_score === null &&
          match.team_b_score === null
      ) ?? null,
    [todayMatches, myMatchIds]
  );
  const myTodayMatch = myResultPendingMatch ?? myCurrentMatch ?? myNextMatch;
  const courtProgressRows = useMemo(
    () =>
      DEFAULT_COURTS.map((court) => {
        const courtMatches = todayMatches.filter((match) => match.court_number === court.court_number);
        const inProgressMatch = courtMatches.find((match) => match.status === "in_progress") ?? null;
        const nextScheduledMatch = courtMatches.find((match) => match.status === "scheduled") ?? null;

        return {
          courtNumber: court.court_number,
          inProgressMatch,
          nextScheduledMatch,
          inProgressCount: courtMatches.filter((match) => match.status === "in_progress").length,
          scheduledCount: courtMatches.filter((match) => match.status === "scheduled").length,
          finishedCount: courtMatches.filter((match) => match.status === "finished").length,
          totalCount: courtMatches.length
        };
      }),
    [todayMatches]
  );
  const todayFinishedMatches = useMemo(
    () =>
      todayMatches
        .filter((match) => match.status === "finished")
        .filter((match) => match.team_a_score !== null && match.team_b_score !== null)
        .sort((a, b) => {
          const left = new Date(b.ended_at ?? b.updated_at ?? b.created_at).getTime();
          const right = new Date(a.ended_at ?? a.updated_at ?? a.created_at).getTime();
          return left - right;
        }),
    [todayMatches]
  );

  const isAdmin = profile?.role === "admin";
  const availableCourtNumbers = useMemo(
    () => courts.filter((court) => court.is_available).map((court) => court.court_number),
    [courts]
  );
  const activeMatchMemberIds = useMemo(() => {
    const activeMatchIds = new Set(
      todayMatches
        .filter((match) => match.status === "scheduled" || match.status === "in_progress")
        .map((match) => match.id)
    );
    return new Set(
      matchPlayers
        .filter((player) => activeMatchIds.has(player.match_id))
        .map((player) => player.member_id)
    );
  }, [todayMatches, matchPlayers]);
  const waitingPresentCount = useMemo(() => {
    let count = 0;
    for (const memberId of todayActiveAttendanceByMemberId.keys()) {
      const p = profileById.get(memberId);
      if (!p || p.display_name === ADMIN_DISPLAY_NAME) continue;
      if (activeMatchMemberIds.has(memberId)) continue;
      count++;
    }
    return count;
  }, [todayActiveAttendanceByMemberId, profileById, activeMatchMemberIds]);
  const waitingMemberRows = useMemo(
    () => buildWaitingMemberRows({
      profiles,
      attendances: todayAttendances,
      matches,
      players: matchPlayers,
      meetingId: todayMeeting?.id ?? "",
      activeMatchMemberIds,
      todayGameCountByMemberId,
      now: waitingClock
    }),
    [
      activeMatchMemberIds,
      matchPlayers,
      matches,
      profiles,
      todayAttendances,
      todayGameCountByMemberId,
      todayMeeting?.id,
      waitingClock
    ]
  );
  const occupiedCourtNumbers = useMemo(
    () => new Set(
      todayMatches
        .filter((match) => match.status === "scheduled" || match.status === "in_progress")
        .map((match) => match.court_number)
    ),
    [todayMatches]
  );
  const hasInProgressMatch = useMemo(
    () => todayMatches.some((match) => match.status === "in_progress"),
    [todayMatches]
  );
  const availableCourtsNowCount = useMemo(
    () => availableCourtNumbers.filter((num) => !occupiedCourtNumbers.has(num)).length,
    [availableCourtNumbers, occupiedCourtNumbers]
  );

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }, []);

  const loadData = useCallback(async () => {
    if (!hasSupabaseConfig) {
      setLoading(false);
      return;
    }

    const [profileResponse, meetingsResponse, attendanceResponse, courtResponse, matchesResponse, players] = await Promise.all([
      supabase.from("profiles").select("*").order("display_name", { ascending: true }),
      supabase.from("meetings").select("*").order("meeting_date", { ascending: false }),
      supabase.from("attendances").select("*").order("checked_in_at", { ascending: false }),
      supabase.from("courts").select("*").order("court_number", { ascending: true }),
      supabase.from("matches").select("*").order("created_at", { ascending: false }),
      loadMatchPlayers(supabase)
    ]);

    if (profileResponse.error) throw profileResponse.error;
    if (meetingsResponse.error) throw meetingsResponse.error;
    if (attendanceResponse.error) throw attendanceResponse.error;
    if (courtResponse.error) {
      setCourtTableReady(false);
      setCourts(
        DEFAULT_COURTS.map((court) => ({
          court_number: court.court_number,
          court_name: court.court_name,
          is_available: false,
          rental_started_at: null,
          rental_ended_at: null,
          updated_at: new Date(0).toISOString()
        }))
      );
    } else {
      setCourtTableReady(true);
      setCourts((courtResponse.data ?? []) as Court[]);
    }
    if (matchesResponse.error) throw matchesResponse.error;

    setProfiles((profileResponse.data ?? []) as Profile[]);
    setMeetings((meetingsResponse.data ?? []) as Meeting[]);
    setAttendances((attendanceResponse.data ?? []) as Attendance[]);
    setMatches((matchesResponse.data ?? []) as Match[]);
    setMatchPlayers(players);
  }, []);

  const hydrate = useCallback(async () => {
    setLoading(true);
    if (hasSupabaseConfig) {
      await fetch("/api/system/ensure-admin", { method: "POST" }).catch(() => undefined);
    }

    const {
      data: { session: freshSession }
    } = await supabase.auth.getSession();
    setSession(freshSession);

    if (!freshSession?.user) {
      setProfile(null);
      setLoading(false);
      return;
    }

    const { data, error } = await supabase.from("profiles").select("*").eq("id", freshSession.user.id).single();

    if (error) {
      setProfile(null);
      setLoading(false);
      return;
    }

    setProfile(data as Profile);
    await loadData();
    setLoading(false);
  }, [loadData]);

  useEffect(() => {
    hydrate();
    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) setProfile(null);
    });

    return () => subscription.unsubscribe();
  }, [hydrate]);

  useEffect(() => {
    if (!session?.user || !profile || loading) return;

    const poll = window.setInterval(async () => {
      if (pollingInFlightRef.current) return;

      pollingInFlightRef.current = true;
      try {
        await loadData();
      } catch {
        // Keep polling quiet so transient network errors do not interrupt play.
      } finally {
        pollingInFlightRef.current = false;
      }
    }, 2000);

    return () => window.clearInterval(poll);
  }, [loadData, loading, profile, session?.user]);

  useEffect(() => {
    const updateWaitingClock = () => setWaitingClock(Date.now());
    updateWaitingClock();
    const timer = window.setInterval(updateWaitingClock, 60_000);
    document.addEventListener("visibilitychange", updateWaitingClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", updateWaitingClock);
    };
  }, []);

  useEffect(() => {
    const drafts = Object.fromEntries(
      profiles.map((row) => [
        row.id,
        {
          display_name: row.display_name,
          phone: row.phone,
          gender: row.gender,
          role: row.role,
          seed_win_rate: row.seed_win_rate
        }
      ])
    );
    setMemberDrafts(drafts);
  }, [profiles]);

  async function guarded(action: () => Promise<void>, success?: string) {
    setBusy(true);
    try {
      await action();
      await loadData();
      if (success) showToast(success);
    } catch (error) {
      const message = error instanceof Error ? error.message : typeof error === "object" && error !== null && "message" in error ? String((error as Record<string, unknown>).message) : "처리에 실패했습니다.";
      showToast(message);
    } finally {
      setBusy(false);
    }
  }

  async function adminFetch(url: string, init?: RequestInit) {
    if (!session?.access_token) throw new Error("세션을 확인할 수 없습니다.");
    const response = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        ...(init?.headers ?? {})
      }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message ?? "관리자 작업에 실패했습니다.");
    return body;
  }

  async function memberFetch(url: string, init?: RequestInit) {
    if (!session?.access_token) throw new Error("세션을 확인할 수 없습니다.");
    const response = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        ...(init?.headers ?? {})
      }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message ?? "요청 처리에 실패했습니다.");
    return body;
  }

  async function createTodayMeeting() {
    await guarded(async () => {
      const { error } = await supabase.from("meetings").upsert(
        {
          meeting_date: today,
          status: "active",
          created_by: profile?.id ?? null
        },
        { onConflict: "meeting_date" }
      );
      if (error) throw error;
    }, "오늘 모임을 준비했습니다.");
  }

  async function startCourtRental(court: Court) {
    await guarded(async () => {
      const { error } = await supabase.from("courts").upsert(
        {
          court_number: court.court_number,
          court_name: courtName(court.court_number),
          is_available: true,
          rental_started_at: new Date().toISOString(),
          rental_ended_at: null
        },
        { onConflict: "court_number" }
      );
      if (error) throw error;

      if (!todayMeeting) {
        showToast(`코트 ${courtName(court.court_number)} 대여를 시작했습니다.`);
        return;
      }

      const generatedCount = await assignWaitingMembers(false);

      showToast(
        generatedCount > 0
          ? `코트 ${courtName(court.court_number)} 대여를 시작하고 충원 또는 신규 배정 ${generatedCount}건을 처리했습니다.`
          : `코트 ${courtName(court.court_number)} 대여를 시작했습니다.`
      );
    });
  }

  async function endCourtRental(court: Court) {
    await guarded(async () => {
      const { error } = await supabase
        .from("courts")
        .update({
          is_available: false,
          rental_ended_at: new Date().toISOString()
        })
        .eq("court_number", court.court_number);
      if (error) throw error;
    }, `코트 ${courtName(court.court_number)} 대여를 종료했습니다.`);
  }

  async function checkIn() {
    if (!profile) return;
    setBusy(true);
    try {
      const body = await memberFetch("/api/member/check-in", {
        method: "POST",
        body: JSON.stringify({ meetingDate: today })
      });
      await loadData();

      const assignedMatches = (body.assignedMatches ?? []) as Array<{
        courtName: string;
        teamA: string[];
        teamB: string[];
        includesCurrentUser: boolean;
      }>;
      const myMatch = assignedMatches.find((match) => match.includesCurrentUser);

      if (body.assignmentWarning) {
        showToast(`출석했습니다. 자동 대진 보류: ${body.assignmentWarning}`);
      } else if (myMatch) {
        showToast(`출석했습니다. 코트 ${myMatch.courtName}에 배정되었습니다.`);
      } else if (assignedMatches.length > 0) {
        showToast(`출석했습니다. 충원 또는 신규 배정 ${assignedMatches.length}건을 처리했습니다.`);
      } else {
        showToast("출석했습니다.");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "출석 처리에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  function checkoutToastMessage(
    baseMessage: string,
    body: {
      waitingMatchCount?: number;
      assignedMatches?: Array<{ courtName: string; includesCurrentUser: boolean }>;
      assignmentWarning?: string | null;
    }
  ) {
    const waitingMatchCount = Number(body.waitingMatchCount ?? 0);
    const assignedMatches = body.assignedMatches ?? [];
    const details: string[] = [];

    if (waitingMatchCount > 0) {
      details.push(`기존 참여자를 유지한 경기 ${waitingMatchCount}건이 충원 대기 중입니다.`);
    }

    if (assignedMatches.length > 0) {
      details.push(`충원 또는 신규 배정 ${assignedMatches.length}건을 처리했습니다.`);
    }

    if (body.assignmentWarning) {
      details.push(`자동 대진 보류: ${body.assignmentWarning}`);
    }

    return [baseMessage, ...details].join(" ");
  }

  async function checkOut(memberId = profile?.id) {
    if (!todayMeeting || !memberId) return;

    const memberMatchIds = new Set(matchPlayers.filter((player) => player.member_id === memberId).map((player) => player.match_id));
    const assignedMatch = todayMatches.find((match) => memberMatchIds.has(match.id) && (match.status === "scheduled" || match.status === "in_progress"));
    const isInProgress = assignedMatch?.status === "in_progress";

    setConfirmDialog({
      title: isInProgress ? "현재 경기 중인데도 퇴장하시겠습니까?" : assignedMatch ? "대체 선수를 배정하고 퇴장하시겠습니까?" : "정말 퇴장하시겠습니까?",
      message: isInProgress
        ? "나머지 참여자와 팀은 유지하고 빈자리에 대기 선수를 배정합니다. 대체 인원이 없으면 퇴장 처리 후 충원 대기합니다."
        : assignedMatch
          ? "나머지 참여자와 팀은 유지하고 빈자리에 대기 선수를 배정합니다. 대체 인원이 없으면 퇴장 처리 후 충원 대기합니다."
          : "",
      confirmLabel: assignedMatch ? "퇴장 및 대체 배정" : "확인",
      onConfirm: async () => {
        setBusy(true);
        try {
          const body = await memberFetch("/api/member/check-out", {
            method: "POST",
            body: JSON.stringify({ meetingDate: today, confirmReplaceActiveMatch: Boolean(assignedMatch) })
          });
          await loadData();
          showToast(checkoutToastMessage("퇴장 처리했습니다.", body));
        } catch (error) {
          showToast(error instanceof Error ? error.message : "퇴장 처리에 실패했습니다.");
        } finally {
          setBusy(false);
        }
      }
    });
  }

  async function setMemberAttendance(member: Profile, action: "check-in" | "check-out") {
    const isCheckedIn = todayActiveAttendanceByMemberId.has(member.id);
    const memberMatchIds = new Set(matchPlayers.filter((player) => player.member_id === member.id).map((player) => player.match_id));
    const assignedMatch = todayMatches.find((match) => memberMatchIds.has(match.id) && (match.status === "scheduled" || match.status === "in_progress"));
    const isInProgress = assignedMatch?.status === "in_progress";

    if (action === "check-in" && isCheckedIn) {
      showToast(`${member.display_name}님은 이미 출석 중입니다.`);
      return;
    }

    if (action === "check-out" && !isCheckedIn) {
      showToast(`${member.display_name}님은 출석 중이 아닙니다.`);
      return;
    }

    if (action === "check-out") {
      setConfirmDialog({
        title: isInProgress ? `${member.display_name}님은 현재 경기 중입니다. 그래도 퇴장시키시겠습니까?` : assignedMatch ? `${member.display_name}님의 자리에 대체 선수를 배정하고 퇴장시키시겠습니까?` : `${member.display_name}님을 퇴장시키시겠습니까?`,
        message: isInProgress
          ? "나머지 참여자와 팀은 유지하고 빈자리에 대기 선수를 배정합니다. 대체 인원이 없으면 퇴장 처리 후 충원 대기합니다."
          : assignedMatch
            ? "나머지 참여자와 팀은 유지하고 빈자리에 대기 선수를 배정합니다. 대체 인원이 없으면 퇴장 처리 후 충원 대기합니다."
            : "",
        confirmLabel: assignedMatch ? "퇴장 및 대체 배정" : "확인",
        onConfirm: async () => {
          setBusy(true);
          try {
            const body = await adminFetch(`/api/admin/members/${member.id}/attendance`, {
              method: "POST",
              body: JSON.stringify({ action, meetingDate: today, confirmReplaceActiveMatch: Boolean(assignedMatch) })
            });
            await loadData();
            showToast(checkoutToastMessage(`${member.display_name}님을 퇴장 처리했습니다.`, body));
          } catch (error) {
            showToast(error instanceof Error ? error.message : "퇴장 처리에 실패했습니다.");
          } finally {
            setBusy(false);
          }
        }
      });
      return;
    }

    setBusy(true);
    try {
      const body = await adminFetch(`/api/admin/members/${member.id}/attendance`, {
        method: "POST",
        body: JSON.stringify({ action, meetingDate: today })
      });
      await loadData();

      const assignedMatches = (body.assignedMatches ?? []) as Array<{
        courtName: string;
        includesCurrentUser: boolean;
      }>;
      const memberMatch = assignedMatches.find((match) => match.includesCurrentUser);

      if (body.assignmentWarning) {
        showToast(`${member.display_name}님을 출석 처리했습니다. 자동 대진 보류: ${body.assignmentWarning}`);
      } else if (memberMatch) {
        showToast(`${member.display_name}님을 출석 처리했습니다. 코트 ${memberMatch.courtName}에 배정됐습니다.`);
      } else if (assignedMatches.length > 0) {
        showToast(`${member.display_name}님을 출석 처리했습니다. 충원 또는 신규 배정 ${assignedMatches.length}건을 처리했습니다.`);
      } else {
        showToast(`${member.display_name}님을 출석 처리했습니다.`);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "회원 출석 처리에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function assignWaitingMembers(requireGenerated: boolean) {
    if (!todayMeeting) return 0;
    const body = await adminFetch("/api/admin/matches", {
      method: "POST",
      body: JSON.stringify({ meetingId: todayMeeting.id })
    });
    const count = body.assignedMatches?.length ?? 0;
    if (!count && requireGenerated) {
      throw new Error("충원 또는 새 대진에 배정할 대기 인원이 없거나 빈 가용 코트가 없습니다.");
    }
    return count;
  }

  async function createDraw() {
    if (!todayMeeting) return;
    await guarded(async () => {
      await assignWaitingMembers(true);
    }, "대진표를 생성했습니다.");
  }

  async function runReassignment() {
    if (!todayMeeting) return;
    setBusy(true);
    try {
      const body = await adminFetch("/api/admin/operations", {
        method: "POST",
        body: JSON.stringify({ meetingId: todayMeeting.id, operation: "reassign" })
      });
      await loadData();
      const count = body.assignedMatches?.length ?? 0;
      showToast(count > 0 ? `충원 또는 신규 대진 ${count}건을 재배정했습니다.` : "현재 추가로 배정할 대상이 없습니다.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "재배정에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  function resetAndReassign() {
    if (!todayMeeting) return;
    setConfirmDialog({
      title: "현재 경기를 모두 중단하고 다시 배정하시겠습니까?",
      message: "예정 및 진행 중인 경기 기록은 삭제됩니다. 완료된 경기 결과와 현재 출석자는 유지하고, 가용 코트와 배정 규칙에 따라 새 대진을 만듭니다.",
      confirmLabel: "전체 중단 후 재배정",
      onConfirm: async () => {
        setBusy(true);
        try {
          const body = await adminFetch("/api/admin/operations", {
            method: "POST",
            body: JSON.stringify({ meetingId: todayMeeting.id, operation: "reset-and-reassign" })
          });
          await loadData();
          showToast(body.assignmentWarning
            ? `경기 ${body.stoppedMatchCount ?? 0}건을 중단했습니다. 새 배정 보류: ${body.assignmentWarning} 경기 운영에서 재배정을 다시 실행해주세요.`
            : `경기 ${body.stoppedMatchCount ?? 0}건을 중단하고 새 대진 ${body.assignedMatches?.length ?? 0}건을 배정했습니다.`);
        } catch (error) {
          showToast(error instanceof Error ? error.message : "전체 재배정에 실패했습니다.");
        } finally {
          setBusy(false);
        }
      }
    });
  }

  function closeTodayMeeting() {
    if (!todayMeeting) return;
    setConfirmDialog({
      title: "오늘 모임을 종료하시겠습니까?",
      message: `예정 및 진행 중인 경기를 모두 중단하고 현재 출석자 ${todayActiveAttendanceByMemberId.size}명을 전원 퇴장 처리합니다. 완료된 경기 결과는 유지됩니다.`,
      confirmLabel: "모임 종료 및 전원 퇴장",
      onConfirm: async () => {
        setBusy(true);
        try {
          const body = await adminFetch("/api/admin/operations", {
            method: "POST",
            body: JSON.stringify({ meetingId: todayMeeting.id, operation: "close-meeting" })
          });
          await loadData();
          showToast(`오늘 모임을 종료했습니다. 경기 ${body.stoppedMatchCount ?? 0}건 중단, ${body.checkedOutCount ?? 0}명 퇴장 처리했습니다.`);
        } catch (error) {
          showToast(error instanceof Error ? error.message : "모임 종료에 실패했습니다.");
        } finally {
          setBusy(false);
        }
      }
    });
  }

  async function finishMatch(match: Match) {
    setConfirmDialog({
      title: "정말 경기를 종료하시겠습니까?",
      message: "종료 후 반드시 경기 결과를 입력해야 합니다.",
      confirmLabel: "종료",
      onConfirm: async () => {
        await guarded(async () => {
          await memberFetch("/api/member/matches/finish", {
            method: "POST",
            body: JSON.stringify({ matchId: match.id })
          });
        }, "경기를 종료했습니다.");
      }
    });
  }

  async function fillMatchVacancy(match: Match) {
    setBusy(true);
    try {
      const body = await memberFetch("/api/member/matches/fill", {
        method: "POST",
        body: JSON.stringify({ matchId: match.id })
      });
      await loadData();
      showToast(body.filled
        ? "대기자를 빈자리에 배정했습니다."
        : "충원 가능한 대기자가 없거나 빈자리가 이미 채워졌습니다.");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "대기자 충원에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  function cancelMatchAssignment(match: Match) {
    setConfirmDialog({
      title: "경기 배정을 취소하고 다시 배정하시겠습니까?",
      message: "이 경기의 배정이 삭제되고 출석 중인 선수를 기준으로 자동 배정합니다. 같은 대진이 다시 배정될 수도 있습니다.",
      confirmLabel: "배정 취소 후 재배정",
      onConfirm: async () => {
        setBusy(true);
        try {
          const body = await memberFetch("/api/member/matches/cancel", {
            method: "POST", body: JSON.stringify({ matchId: match.id })
          });
          await loadData();
          showToast(body.assignmentWarning
            ? `배정을 취소했습니다. 자동 재배정 보류: ${body.assignmentWarning}`
            : `배정을 취소하고 ${body.assignedMatches?.length ?? 0}건을 배정했습니다.`);
        } catch (error) {
          showToast(error instanceof Error ? error.message : "배정 취소에 실패했습니다.");
        } finally {
          setBusy(false);
        }
      }
    });
  }

  async function reconfigureMatch(match: Match) {
    setBusy(true);
    try {
      const body = await memberFetch("/api/member/matches/reconfigure", {
        method: "POST",
        body: JSON.stringify({ matchId: match.id })
      });
      await loadData();
      showToast(`팀 구성을 변경했습니다.${body.pairingNumber ? ` 현재 ${body.pairingNumber}번 조합입니다.` : ""}`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "팀 재구성에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function saveResult(match: Match, teamAScore: number, teamBScore: number, options: { autoAssign?: boolean } = {}) {
    if (!Number.isFinite(teamAScore) || !Number.isFinite(teamBScore) || teamAScore < 0 || teamBScore < 0) {
      showToast("0 이상의 점수를 입력해주세요.");
      return;
    }

    setBusy(true);
    try {
      const body = await memberFetch("/api/member/matches/result", {
        method: "POST",
        body: JSON.stringify({ matchId: match.id, teamAScore, teamBScore, autoAssign: options.autoAssign !== false })
      });
      await loadData();

      const assignedMatches = (body.assignedMatches ?? []) as Array<{
        courtName: string;
        includesCurrentUser: boolean;
      }>;
      const myMatch = assignedMatches.find((row) => row.includesCurrentUser);

      if (myMatch) {
        showToast(`결과를 저장했습니다. 다음 경기: 코트 ${myMatch.courtName}`);
      } else if (assignedMatches.length > 0) {
        showToast(`결과를 저장했습니다. 충원 또는 신규 배정 ${assignedMatches.length}건을 처리했습니다.`);
      } else {
        showToast("결과를 저장했습니다.");
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "결과 저장에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function updateMember(memberId: string) {
    const draft = memberDrafts[memberId];
    if (!draft) return;

    const seedWinRate = Number(draft.seed_win_rate);

    if (!Number.isFinite(seedWinRate) || seedWinRate < 0 || seedWinRate > 100) {
      showToast("기준 승률은 0~100 사이 값으로 입력해주세요.");
      return;
    }

    await guarded(async () => {
      const body = await adminFetch(`/api/admin/members/${memberId}`, {
        method: "PATCH",
        body: JSON.stringify({ ...draft, seed_win_rate: seedWinRate })
      });
      if (body.profile?.id === profile?.id) setProfile(body.profile as Profile);
    }, "회원 정보를 저장했습니다.");
  }

  async function createMember() {
    const isGuest = true;
    const displayName = newMemberDraft.displayName.trim();
    const phone = newMemberDraft.phone.trim() || "게스트";
    const loginId = normalizeLoginId(displayName);
    const seedWinRate = Number(newMemberDraft.seedWinRate);

    if (!displayName || !phone) {
      showToast("게스트 이름을 입력해주세요.");
      return;
    }

    if (!Number.isFinite(seedWinRate) || seedWinRate < 0 || seedWinRate > 100) {
      showToast("기준 승률은 0~100 사이 값으로 입력해주세요.");
      return;
    }

    setBusy(true);
    try {
      const body = await adminFetch("/api/admin/members", {
        method: "POST",
        body: JSON.stringify({
          displayName,
          phone,
          gender: newMemberDraft.gender,
          loginId,
          isGuest,
          seedWinRate,
          meetingDate: today
        })
      });

      setNewMemberDraft({
        displayName: "",
        phone: "",
        gender: "male",
        seedWinRate: 50
      });
      await loadData();

      const assignedMatches = (body.assignedMatches ?? []) as Array<{
        courtName: string;
        includesCurrentUser: boolean;
      }>;
      const guestMatch = assignedMatches.find((match) => match.includesCurrentUser);
      const savedMessage = `${body.displayName ?? displayName} 게스트를 추가했습니다. 기준 승률 ${seedWinRate.toFixed(1)}%로 저장되었습니다.`;
      const attendanceMessage = body.checkedIn ? `${savedMessage} 오늘 모임에 출석 처리했습니다.` : savedMessage;

      if (body.assignmentWarning) {
        showToast(`${attendanceMessage} 자동 대진 보류: ${body.assignmentWarning}`);
      } else if (guestMatch) {
        showToast(`${attendanceMessage} 코트 ${guestMatch.courtName}에 배정됐습니다.`);
      } else if (assignedMatches.length > 0) {
        showToast(`${attendanceMessage} 충원 또는 신규 배정 ${assignedMatches.length}건을 처리했습니다.`);
      } else {
        showToast(attendanceMessage);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : "게스트 추가에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function setMemberRole(member: Profile, role: Role) {
    if (member.role === role) return;

    if (member.id === profile?.id && role !== "admin") {
      showToast("본인의 관리자 권한은 삭제할 수 없습니다.");
      return;
    }

    if (role === "admin") {
      setConfirmDialog({
        title: `${member.display_name}님에게 관리자 권한을 부여하시겠습니까?`,
        message: "",
        confirmLabel: "확인",
        onConfirm: async () => {
          await guarded(async () => {
            const body = await adminFetch(`/api/admin/members/${member.id}`, {
              method: "PATCH",
              body: JSON.stringify({ role })
            });
            if (body.profile?.id === profile?.id) setProfile(body.profile as Profile);
          }, `${member.display_name}님에게 관리자 권한을 부여했습니다.`);
        }
      });
    } else {
      setConfirmDialog({
        title: `${member.display_name}님의 관리자 권한을 삭제하시겠습니까?`,
        message: "삭제 후에는 일반 회원 권한으로 전환됩니다.",
        confirmLabel: "확인",
        onConfirm: async () => {
          await guarded(async () => {
            const body = await adminFetch(`/api/admin/members/${member.id}`, {
              method: "PATCH",
              body: JSON.stringify({ role })
            });
            if (body.profile?.id === profile?.id) setProfile(body.profile as Profile);
          }, `${member.display_name}님의 관리자 권한을 삭제했습니다.`);
        }
      });
    }
  }

  async function resetPassword(memberId: string) {
    const member = profiles.find((p) => p.id === memberId);
    if (!member) return;
    setConfirmDialog({
      title: `${member.display_name}님의 비밀번호를 초기화하시겠습니까?`,
      message: `비밀번호가 ${RESET_PASSWORD}로 초기화됩니다.`,
      confirmLabel: "확인",
      onConfirm: async () => {
        await guarded(async () => {
          await adminFetch("/api/admin/reset-password", {
            method: "POST",
            body: JSON.stringify({ memberId })
          });
        }, `비밀번호를 ${RESET_PASSWORD}로 초기화했습니다.`);
      }
    });
  }

  async function deleteMember(memberId: string) {
    if (memberId === profile?.id) {
      showToast("본인 계정은 삭제할 수 없습니다.");
      return;
    }

    const member = profiles.find((p) => p.id === memberId);
    if (!member) return;
    setConfirmDialog({
      title: `${member.display_name} 회원을 삭제하시겠습니까?`,
      message: "삭제된 계정은 복구할 수 없습니다.",
      confirmLabel: "확인",
      onConfirm: async () => {
        await guarded(async () => {
          await adminFetch(`/api/admin/members/${memberId}`, { method: "DELETE" });
        }, "회원을 삭제했습니다.");
      }
    });
  }

  async function deleteMatchRecord(match: Match) {
    const matchDate = formatDate(meetingDateById.get(match.meeting_id) ?? "");

    if (!window.confirm(`${matchDate} 코트 ${courtName(match.court_number)} 라운드 ${match.round_number} 경기 기록을 삭제할까요?`)) return;

    await guarded(async () => {
      await adminFetch(`/api/admin/matches/${match.id}`, { method: "DELETE" });
    }, "경기 기록을 삭제했습니다.");
  }

  async function deleteAllFinishedMatchRecords() {
    const recordCount = allFinishedMatches.length;

    if (recordCount === 0) {
      showToast("삭제할 경기 기록이 없습니다.");
      return;
    }

    if (!window.confirm(`완료된 전체 경기 기록 ${recordCount}건을 모두 삭제할까요?\n삭제하면 랭킹과 전적에서도 제외됩니다.`)) return;

    setBusy(true);
    try {
      const body = await adminFetch("/api/admin/matches", {
        method: "DELETE",
        body: JSON.stringify({ confirmAllFinishedMatches: true })
      });
      await loadData();
      showToast(`${body.deletedCount ?? recordCount}건의 경기 기록을 삭제했습니다.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "경기 기록 삭제에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setConfirmDialog({
      title: "정말 로그아웃하시겠습니까?",
      message: "",
      confirmLabel: "확인",
      onConfirm: async () => {
        await supabase.auth.signOut();
        setSession(null);
        setProfile(null);
        setTab("today");
      }
    });
  }

  function matchTeam(matchId: string, team: Team) {
    return matchPlayers.filter((row) => row.match_id === matchId && row.team === team).map((row) => row.member_id);
  }

  function names(ids: string[], includeTodayStats = false) {
    return ids
      .filter((id) => visibleProfileIds.has(id))
      .map((id) => {
        const name = profileById.get(id)?.display_name ?? "알 수 없음";
        if (!includeTodayStats) return name;

        const todayGames = todayGameCountByMemberId.get(id) ?? 0;
        const winRate = statsAll.get(id)?.winRate ?? 0;
        return `${name} (${todayGames}경기 · ${formatRate(winRate)})`;
      })
      .join(" · ");
  }

  function teamAverageWinRate(ids: string[]) {
    const visibleIds = ids.filter((id) => visibleProfileIds.has(id));
    if (!visibleIds.length) return 0;
    const total = visibleIds.reduce((sum, id) => sum + (statsAll.get(id)?.winRate ?? 0), 0);
    return total / visibleIds.length;
  }

  function renderNamesWithStats(ids: string[]) {
    const visibleIds = ids.filter((id) => visibleProfileIds.has(id));

    return visibleIds.map((id, index) => {
      const name = profileById.get(id)?.display_name ?? "알 수 없음";
      const todayGames = todayGameCountByMemberId.get(id) ?? 0;
      const winRate = statsAll.get(id)?.winRate ?? 0;

      return (
        <span className="member-inline" key={id}>
          <span className="member-name">{name}</span>
          <small className="member-meta">
            {todayGames}경기 · {formatRate(winRate)}
          </small>
          {index < visibleIds.length - 1 && <span className="member-sep"> · </span>}
        </span>
      );
    });
  }

  function isWaitingForPlayers(match: Match) {
    return !match.ended_at && (match.status === "scheduled" || match.status === "in_progress") &&
      (matchTeam(match.id, "A").length < 2 || matchTeam(match.id, "B").length < 2);
  }

  function currentMatchStatus(match: Match) {
    return isWaitingForPlayers(match) ? "충원 대기" : matchDisplayStatus(match);
  }

  function renderMatchCard(match: Match, includeTodayStats = false) {
    const teamA = matchTeam(match.id, "A");
    const teamB = matchTeam(match.id, "B");
    const teamAAvg = teamAverageWinRate(teamA);
    const teamBAvg = teamAverageWinRate(teamB);
    const minutes = elapsedMinutes(match.started_at, match.ended_at);
    const mine = profile ? [...teamA, ...teamB].includes(profile.id) : false;
    const canManageMatch = isAdmin || mine;
    const canReconfigure = canManageMatch && isAssignedInProgress(match) && !isWaitingForPlayers(match) &&
      match.team_a_score === null && match.team_b_score === null;
    const canFinishMatch = canManageMatch && isAssignedInProgress(match) && !isWaitingForPlayers(match);
    const canRecordResult =
      canManageMatch &&
      Boolean(match.ended_at) &&
      (isAdmin || (match.team_a_score === null && match.team_b_score === null));

    return (
      <article className={classNames("match-card", mine && "mine")} key={match.id}>
        <div className="match-head">
          <div>
            <span className="court-name">코트 {courtName(match.court_number)}</span>
            <h3>{currentMatchStatus(match)}</h3>
          </div>
          <span className={classNames("status-pill", matchStatusClass(match))}>{currentMatchStatus(match)}</span>
        </div>

        <div className="teams">
          <div className={classNames("team-row", includeTodayStats && "with-stats")}>
            <span className="team-label">A</span>
            {includeTodayStats && <small className="team-avg">평균 {formatRate(teamAAvg)}</small>}
            <strong className="team-name">{includeTodayStats ? renderNamesWithStats(teamA) : names(teamA)}</strong>
          </div>
          <div className={classNames("team-row", includeTodayStats && "with-stats")}>
            <span className="team-label">B</span>
            {includeTodayStats && <small className="team-avg">평균 {formatRate(teamBAvg)}</small>}
            <strong className="team-name">{includeTodayStats ? renderNamesWithStats(teamB) : names(teamB)}</strong>
          </div>
        </div>

        {isWaitingForPlayers(match) && (
          <p className="muted">기존 참여자와 팀을 유지하며 {4 - teamA.length - teamB.length}명 충원 대기 중입니다.</p>
        )}
        <div className="match-meta">
          <span>시작 {formatTime(match.started_at)}</span>
          <span>종료 {formatTime(match.ended_at)}</span>
          <span>{minutes === null ? "소요 -" : `${minutes}분`}</span>
        </div>

        {match.team_a_score !== null && match.team_b_score !== null && (
          <div className="score-line">
            <strong>
              {match.team_a_score} : {match.team_b_score}
            </strong>
            <span>{matchResultLabel(match)}</span>
          </div>
        )}

        {canManageMatch && (
          <>
            <div className="match-actions">
              <button className="full-button" disabled={busy || !canReconfigure} type="button" onClick={() => reconfigureMatch(match)}>
                <RotateCcw size={18} />
                팀 재구성
              </button>
              <button className="full-button danger" disabled={busy || !canFinishMatch} type="button" onClick={() => finishMatch(match)}>
                <StopCircle size={18} />
                종료
              </button>
            </div>
            {isWaitingForPlayers(match) && (
              <button className="full-button" disabled={busy} type="button" onClick={() => fillMatchVacancy(match)}>
                대기자 충원
              </button>
            )}
            {isAssignedInProgress(match) && match.team_a_score === null && match.team_b_score === null && (
              <button className="full-button" disabled={busy} type="button" onClick={() => cancelMatchAssignment(match)}>
                배정 취소 후 재배정
              </button>
            )}
            {canReconfigure && <p className="muted">누를 때마다 가능한 3개 팀 조합이 순환합니다. 원하는 구성에서 멈추면 그대로 확정됩니다.</p>}
            {canRecordResult && <ResultForm disabled={busy} match={match} onSave={saveResult} />}
          </>
        )}
      </article>
    );
  }

  function renderMemberManagementCard(member: Profile) {
    const latestAttendance = todayLatestAttendanceByMemberId.get(member.id);
    const isCheckedIn = todayActiveAttendanceByMemberId.has(member.id);
    const hasActiveMatch = activeMatchMemberIds.has(member.id);
    const currentWait = latestAttendance && isCheckedIn
      ? Math.floor(accumulatedWaitingMinutes(
          member.id,
          latestAttendance,
          matches,
          matchPlayers,
          todayMeeting?.id ?? "",
          waitingClock
        ))
      : 0;
    const draft = memberDrafts[member.id] ?? {
      display_name: member.display_name,
      phone: member.phone,
      gender: member.gender,
      role: member.role,
      seed_win_rate: member.seed_win_rate
    };
    const nextRole = member.role === "admin" ? "member" : "admin";

    return (
      <article className={classNames("member-card", member.is_guest && "guest")} key={member.id}>
        {!member.is_guest && (
          <div className="section-head">
            <h3>회원</h3>
          </div>
        )}
        <div className="member-form">
          <label>
            이름
            <input
              value={draft.display_name}
              onChange={(event) =>
                setMemberDrafts((rows) => ({
                  ...rows,
                  [member.id]: { ...draft, display_name: event.target.value }
                }))
              }
            />
          </label>
          <label>
            전화번호
            <input
              inputMode="tel"
              value={draft.phone}
              onChange={(event) =>
                setMemberDrafts((rows) => ({
                  ...rows,
                  [member.id]: { ...draft, phone: event.target.value }
                }))
              }
            />
          </label>
          <label>
            성별
            <select
              value={draft.gender}
              onChange={(event) =>
                setMemberDrafts((rows) => ({
                  ...rows,
                  [member.id]: { ...draft, gender: event.target.value as Gender }
                }))
              }
            >
              <option value="male">남성</option>
              <option value="female">여성</option>
              <option value="other">기타</option>
            </select>
          </label>
          {!member.is_guest && (
            <label>
              권한
              <select
                value={draft.role}
                onChange={(event) =>
                  setMemberDrafts((rows) => ({
                    ...rows,
                    [member.id]: { ...draft, role: event.target.value as Role }
                  }))
                }
              >
                <option value="member">회원</option>
                <option value="admin">관리자</option>
              </select>
            </label>
          )}
          <label>
            기준 승률 (%)
            <input
              inputMode="decimal"
              max={100}
              min={0}
              step={0.1}
              type="number"
              value={draft.seed_win_rate}
              onChange={(event) =>
                setMemberDrafts((rows) => ({
                  ...rows,
                  [member.id]: { ...draft, seed_win_rate: event.target.value }
                }))
              }
            />
          </label>
        </div>

        <div className="member-status-row">
          <div>
            <strong>오늘 출석</strong>
            <small>
              {isCheckedIn
                ? hasActiveMatch
                  ? `출석 ${formatTime(latestAttendance?.checked_in_at)} (경기 중)`
                  : `출석 ${formatTime(latestAttendance?.checked_in_at)} (${currentWait}분 대기)`
                : latestAttendance?.checked_out_at
                  ? `최근 퇴장 ${formatTime(latestAttendance.checked_out_at)}`
                  : "오늘 출석 기록 없음"}
            </small>
          </div>
          <span className={classNames("status-pill", isCheckedIn && "in_progress")}>
            {isCheckedIn ? "출석 중" : latestAttendance?.checked_out_at ? "퇴장 완료" : "미출석"}
          </span>
        </div>

        <div className="member-attendance-actions">
          <button
            className="small-button primary"
            disabled={busy || isCheckedIn}
            type="button"
            onClick={() => setMemberAttendance(member, "check-in")}
          >
            <CheckCircle2 size={16} />
            출석
          </button>
          <button
            className="small-button danger"
            disabled={busy || !isCheckedIn}
            type="button"
            onClick={() => setMemberAttendance(member, "check-out")}
          >
            <DoorOpen size={16} />
            퇴장
          </button>
        </div>

        <div className="member-actions">
          <button className="icon-button primary" disabled={busy} title="저장" type="button" onClick={() => updateMember(member.id)}>
            <Save size={17} />
          </button>
          {!member.is_guest && (
            <>
              <button className="icon-button" disabled={busy} title="비밀번호 초기화" type="button" onClick={() => resetPassword(member.id)}>
                <RotateCcw size={17} />
              </button>
              <button
                className={classNames("icon-button", member.role === "admin" ? "danger" : "primary")}
                disabled={busy || (member.id === profile?.id && member.role === "admin")}
                title={member.role === "admin" ? "관리자 권한 삭제" : "관리자 권한 부여"}
                type="button"
                onClick={() => setMemberRole(member, nextRole)}
              >
                {member.role === "admin" ? <User size={17} /> : <Shield size={17} />}
              </button>
            </>
          )}
          <button className="icon-button danger" disabled={busy} title="삭제" type="button" onClick={() => deleteMember(member.id)}>
            <Trash2 size={17} />
          </button>
        </div>
      </article>
    );
  }

  if (loading) {
    return (
      <main className="splash">
        <div className="brand-mark">AM5</div>
        <p>불러오는 중</p>
      </main>
    );
  }

  if (!session || !profile) {
    return <AuthScreen onLoginComplete={hydrate} />;
  }

  if (profile.must_change_password) {
    return <PasswordChangeScreen profile={profile} onChanged={hydrate} />;
  }

  const meetingSelectPanel = (
    <section className="panel">
      <label>
        지난 모임 날짜 선택
        <select value={selectedPastMeetingId} onChange={(event) => setResultMeetingId(event.target.value)}>
          {pastMeetings.length ? (
            pastMeetings.map((meeting) => (
              <option key={meeting.id} value={meeting.id}>
                {formatDate(meeting.meeting_date)}
              </option>
            ))
          ) : (
            <option value="">지난 모임 기록 없음</option>
          )}
        </select>
      </label>
    </section>
  );

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="plain-brand" title="홈" aria-label="홈" type="button" onClick={() => setTab("today")}>
          <Image className="header-logo" src={am5Logo} alt="" priority />
        </button>
        <div className="top-actions">
          {isAdmin && (
            <>
              <button className={classNames("icon-button", tab === "members" && "active")} title="회원 관리" aria-label="회원 관리" type="button" onClick={() => setTab("members")}>
                <Users size={19} />
                <span>회원<br />관리</span>
              </button>
              <button className={classNames("icon-button", tab === "monitor" && "active")} title="경기 정보" aria-label="경기 정보" type="button" onClick={() => setTab("monitor")}>
                <ChartNoAxesColumnIncreasing size={19} />
                <span>경기<br />정보</span>
              </button>
              <button className={classNames("icon-button", tab === "operations" && "active")} title="경기 운영" aria-label="경기 운영" type="button" onClick={() => setTab("operations")}>
                <ListRestart size={19} />
                <span>경기<br />운영</span>
              </button>
              <button className={classNames("icon-button", tab === "courts" && "active")} title="코트 관리" aria-label="코트 관리" type="button" onClick={() => setTab("courts")}>
                <LayoutGrid size={19} />
                <span>코트<br />관리</span>
              </button>
            </>
          )}
        </div>
      </header>

      <section className="content">
        {tab === "today" && (
          <div className="screen">
            {!isPresent ? (
              <section className="today-focus-panel">
                <p className="eyebrow">{formatDate(today)}</p>
                <h1>{profileDisplayName(profile)}님, 오늘도 즐겁게 시작해볼까요?</h1>
                <h1 className="guide">참석을 누르면 오늘 모임 대기열에 들어가고 경기 배정이 시작됩니다.</h1>
                <button className="full-button primary" disabled={busy} type="button" onClick={checkIn}>
                  <CheckCircle2 size={19} />
                  참석하기
                </button>
              </section>
            ) : myTodayMatch ? (
              <>
                <section className="hero-panel">
                  <div>
                    <p className="eyebrow">{formatDate(today)}</p>
                    <h1>{myResultPendingMatch ? "결과를 기록해주세요" : myCurrentMatch ? "내 경기 진행 중" : "내 경기 배정 완료"}</h1>
                  </div>
                  <span className={classNames("attendance-badge", "active")}>출석 중</span>
                </section>
                {renderMatchCard(myTodayMatch)}
              </>
            ) : (
              <section className="today-focus-panel">
                <p className="eyebrow">{formatDate(today)}</p>
                <h1>대기 중입니다</h1>
                {hasInProgressMatch ? (
                  <h1>현재 모든 코트에서 경기 중입니다</h1>
                ) : waitingPresentCount < 4 ? (
                  <h1>아직 {4 - waitingPresentCount}명이 부족해 경기를 배정할 수 없습니다. 빨리 오라고 독촉하세요!!</h1>
                ) : availableCourtsNowCount === 0 ? (
                  <h1>현재 모든 코트에서 경기 중입니다</h1>
                ) : null}
                <p className="muted">대기 인원 {waitingPresentCount}명 | 가용 코트 {availableCourtsNowCount}면</p>
                <div className="waiting-roster">
                  <div className="section-head">
                    <h2>현재 대기자</h2>
                    <span className="count-chip">{waitingMemberRows.length}명</span>
                  </div>
                  <div className="waiting-roster-list">
                    {waitingMemberRows.map((row, index) => (
                      <div className={classNames("waiting-roster-row", row.memberId === profile.id && "mine")} key={row.memberId}>
                        <div className="waiting-member-name">
                          <span className="waiting-rank">{index + 1}</span>
                          <strong>{row.name}</strong>
                          {row.memberId === profile.id && <small>나</small>}
                        </div>
                        <div className="waiting-stat">
                          <span>경기수</span>
                          <strong>{row.games}경기</strong>
                        </div>
                        <div className="waiting-stat">
                          <span>대기시간</span>
                          <strong>{row.waitingMinutes}분</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="quick-actions single">
                  <button className="full-button danger" disabled={busy} type="button" onClick={() => checkOut()}>
                    <DoorOpen size={19} />
                    퇴장하기
                  </button>
                </div>
              </section>
            )}
          </div>
        )}

        {(tab === "results" || tab === "records") && (
          <div className="screen">
            <div className="section-head">
              <div>
                <p className="eyebrow">{tab === "results" ? formatDate(today) : "지난 모임 조회"}</p>
                <h1>{tab === "results" ? livePageLabels[livePage] : "지난 경기 기록"}</h1>
              </div>
            </div>

            {tab === "records" && meetingSelectPanel}

            {tab === "results" && (
              <div className="segmented compact" aria-label="라이브 화면 선택">
                {(["current", "matches", "players"] as LivePage[]).map((page) => (
                  <button aria-pressed={livePage === page} className={livePage === page ? "active" : ""} key={page} type="button" onClick={() => setLivePage(page)}>
                    {livePageLabels[page]}
                  </button>
                ))}
              </div>
            )}

            {tab === "results" && livePage === "current" && (
              <section className="panel">
                <div className="section-head">
                  <h2>현재 경기</h2>
                  <span className="count-chip">{todayPendingMatches.length}경기</span>
                </div>
                <p className="muted">출석 {todayActiveAttendanceByMemberId.size}명 · 대기 {waitingPresentCount}명</p>
                {todayPendingMatches.length ? (
                  <div className="match-list">{todayPendingMatches.map((match) => renderMatchCard(match))}</div>
                ) : (
                  <p className="empty">현재 진행 중이거나 배정 대기 중인 경기가 없습니다.</p>
                )}
              </section>
            )}

            {(tab === "records" || livePage === "matches") && <section className="panel">
              <div className="section-head">
                <h2>{tab === "results" ? "오늘 경기 결과" : "경기 결과"}</h2>
                <span className="count-chip">{resultMatches.length}경기</span>
              </div>
              {resultMatches.length ? (
                <div className="match-list">
                  {resultMatches.map((match) => {
                    const teamA = matchTeam(match.id, "A");
                    const teamB = matchTeam(match.id, "B");
                    const minutes = elapsedMinutes(match.started_at, match.ended_at);

                    return (
                      <article className="match-card" key={match.id}>
                        <div className="match-head">
                          <div>
                            <span className="court-name">코트 {courtName(match.court_number)}</span>
                            <h3>라운드 {match.round_number}</h3>
                          </div>
                          <div className="match-head-actions">
                            <span className={classNames("status-pill", "finished")}>종료</span>
                            {isAdmin && (
                              <button
                                className="icon-button danger"
                                disabled={busy}
                                title="경기 기록 삭제"
                                type="button"
                                onClick={() => deleteMatchRecord(match)}
                              >
                                <Trash2 size={17} />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="teams">
                          <div className="team-row">
                            <span className="team-label">A</span>
                            <strong className="team-name">{names(teamA)}</strong>
                          </div>
                          <div className="team-row">
                            <span className="team-label">B</span>
                            <strong className="team-name">{names(teamB)}</strong>
                          </div>
                        </div>

                        <div className="score-line">
                          <strong>
                            {match.team_a_score} : {match.team_b_score}
                          </strong>
                          <span>{matchResultLabel(match)}</span>
                        </div>

                        <div className="match-meta">
                          <span>시작 {formatTime(match.started_at)}</span>
                          <span>종료 {formatTime(match.ended_at)}</span>
                          <span>{minutes === null ? "소요 -" : `${minutes}분`}</span>
                        </div>

                        {isAdmin && (
                          <ResultForm
                            disabled={busy}
                            match={match}
                            onSave={(targetMatch, teamAScore, teamBScore) =>
                              saveResult(targetMatch, teamAScore, teamBScore, { autoAssign: false })
                            }
                          />
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="empty">{tab === "results" ? "오늘 기록된 경기 결과가 없습니다." : "선택한 날짜에 기록된 경기 결과가 없습니다."}</p>
              )}
            </section>}

            {(tab === "records" || livePage === "players") && <section className="panel">
              <div className="section-head">
                <h2>{tab === "results" ? "선수별 결과" : "선수별 기록"}</h2>
                <span className="count-chip">{playerMeetingResults.length}명</span>
              </div>
              {playerMeetingResults.length ? (
                <div className="player-result-list">
                  {playerMeetingResults.map((row) => (
                    <article className="player-result-card" key={row.memberId}>
                      <div className="player-result-head">
                        <div>
                          <h3>{row.name}</h3>
                          <p>
                            {row.games}전 {row.wins}승 {row.draws}무 {row.losses}패
                          </p>
                        </div>
                        <strong className="player-result-rate">
                          {row.games ? formatRate((row.points / (row.games * 2)) * 100) : "-"}
                        </strong>
                      </div>

                      <div className="player-result-matches" aria-label={`${row.name} 경기별 결과`}>
                        {row.matchResults.map((matchResult) => (
                          <span
                            className={classNames("player-result-badge", `result-${matchResult.result}`)}
                            key={matchResult.matchId}
                          >
                            {matchResult.roundNumber}R · 코트 {courtName(matchResult.courtNumber)} · {matchResult.score} · {matchResult.result}
                          </span>
                        ))}
                      </div>

                      <div className="player-time-grid">
                        <div>
                          <span>총게임수</span>
                          <strong>{row.games}경기</strong>
                        </div>
                        <div>
                          <span>출석시간</span>
                          <strong>{formatDuration(row.attendanceMinutes)}</strong>
                        </div>
                        <div>
                          <span>실제 경기시간</span>
                          <strong>{formatDuration(row.playingMinutes)}</strong>
                        </div>
                        <div>
                          <span>대기시간</span>
                          <strong>{formatDuration(row.waitingMinutes)}</strong>
                        </div>
                      </div>

                      <div className="player-attendance-meta">
                        <span>입장 {formatTime(row.checkedInAt)}</span>
                        <span>퇴장 {row.checkedOutAt ? formatTime(row.checkedOutAt) : "기록 없음"}</span>
                        {row.attendanceCount > 1 && <span>{row.attendanceCount}회 출석</span>}
                      </div>
                    </article>
                  ))}
                  <p className="helper-text">대기시간은 출석 후 마지막 경기 시작 직전까지의 체류시간에서 이전 경기 진행시간을 제외한 값입니다.</p>
                </div>
              ) : (
                <p className="empty">{tab === "results" ? "오늘 기록된 선수별 결과가 없습니다." : "선택한 날짜에 기록된 선수별 결과가 없습니다."}</p>
              )}
            </section>}
          </div>
        )}

        {tab === "ranking" && (
          <div className="screen">
            <div className="section-head">
              <div>
                <p className="eyebrow">
                  {rankingScope === "month" ? currentMonthKey() : rankingScope === "year" ? currentYearKey() : "누적"}
                </p>
                <h1>랭킹</h1>
              </div>
            </div>
            <div className="segmented compact">
              {(["month", "year", "all"] as RankingScope[]).map((scope) => (
                <button className={rankingScope === scope ? "active" : ""} key={scope} type="button" onClick={() => setRankingScope(scope)}>
                  {scopeLabels[scope]}
                </button>
              ))}
            </div>
            <div className="ranking-list">
              {rankingRows.map((row) => (
                <article className="ranking-row" key={row.memberId}>
                  <span className="rank-number">{row.rank}</span>
                  <div>
                    <strong>{row.name}</strong>
                    <small>{genderLabels[row.gender]}</small>
                  </div>
                  <div className="rank-stats">
                    <strong>{formatRate(row.winRate)}</strong>
                    <small>
                      {row.games}전 {row.wins}승 {row.draws}무 {row.losses}패 · {row.points}점
                    </small>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {tab === "me" && (
          <div className="screen">
            <section className="profile-panel">
              <div className="avatar">{profileDisplayName(profile).slice(0, 1)}</div>
              <div>
                <h1>{profileDisplayName(profile)}</h1>
                <p className="muted">
                  {genderLabels[profile.gender]} · {roleLabels[profile.role]}
                </p>
              </div>
            </section>

            <section className="summary-grid">
              <div className="metric">
                <span>전체</span>
                <strong>{formatRate(myStatsAll?.winRate ?? 0)}</strong>
              </div>
              <div className="metric">
                <span>월간</span>
                <strong>{formatRate(myStatsMonth?.winRate ?? 0)}</strong>
              </div>
              <div className="metric">
                <span>연간</span>
                <strong>{formatRate(myStatsYear?.winRate ?? 0)}</strong>
              </div>
            </section>

            <section className="panel">
              <div className="section-head">
                <h2>내 전적</h2>
              </div>
              <div className="record-table">
                {[
                  ["전체", myStatsAll],
                  ["월간", myStatsMonth],
                  ["연간", myStatsYear]
                ].map(([label, stats]) => {
                  const row = stats as typeof myStatsAll;
                  return (
                    <div className="record-row" key={label as string}>
                      <span>{label as string}</span>
                      <strong>
                        {row?.games ?? 0}전 {row?.wins ?? 0}승 {row?.draws ?? 0}무 {row?.losses ?? 0}패 · {row?.points ?? 0}점
                      </strong>
                      <span>{formatRate(row?.winRate ?? 0)}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <button className="full-button" type="button" onClick={() => setProfile({ ...profile, must_change_password: true })}>
              <KeyRound size={18} />
              비밀번호 변경
            </button>
            <button className="full-button" type="button" onClick={signOut}>
              <LogOut size={18} />
              로그아웃
            </button>
          </div>
        )}

        {tab === "admin" && isAdmin && (
          <div className="screen">
            <div className="section-head">
              <div>
                <p className="eyebrow">관리자</p>
                <h1>오늘 운영</h1>
              </div>
            </div>

            <div className="admin-actions">
              <button className="full-button primary" disabled={busy} type="button" onClick={createTodayMeeting}>
                <CalendarPlus size={18} />
                모임 생성
              </button>
              <button className="full-button" disabled={!todayMeeting || busy} type="button" onClick={createDraw}>
                <ClipboardList size={18} />
                대진 생성
              </button>
            </div>

            <section className="panel">
              <div className="section-head">
                <h2>회원 출석/퇴장</h2>
                <span className="count-chip">{todayActiveAttendanceByMemberId.size}</span>
              </div>
              <div className="member-list">
                {visibleProfiles.map((member) => {
                  const latestAttendance = todayLatestAttendanceByMemberId.get(member.id);
                  const isCheckedIn = todayActiveAttendanceByMemberId.has(member.id);

                  return (
                    <article className="member-card" key={member.id}>
                      <div className="member-status-row">
                        <div>
                          <strong>{member.display_name}</strong>
                          <small>
                            {isCheckedIn
                              ? `출석 ${formatTime(latestAttendance?.checked_in_at)}`
                              : latestAttendance?.checked_out_at
                                ? `최근 퇴장 ${formatTime(latestAttendance.checked_out_at)}`
                                : "오늘 출석 기록 없음"}
                          </small>
                        </div>
                        <span className={classNames("status-pill", isCheckedIn && "in_progress")}>
                          {isCheckedIn ? "출석 중" : latestAttendance?.checked_out_at ? "퇴장 완료" : "미출석"}
                        </span>
                      </div>
                      <div className="member-attendance-actions">
                        <button
                          className="small-button primary"
                          disabled={busy || isCheckedIn}
                          type="button"
                          onClick={() => setMemberAttendance(member, "check-in")}
                        >
                          <CheckCircle2 size={16} />
                          출석
                        </button>
                        <button
                          className="small-button danger"
                          disabled={busy || !isCheckedIn}
                          type="button"
                          onClick={() => setMemberAttendance(member, "check-out")}
                        >
                          <DoorOpen size={16} />
                          퇴장
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {tab === "members" && isAdmin && (
          <div className="screen">
            <div className="section-head">
              <div>
                <p className="eyebrow">관리자</p>
                <h1>회원 관리</h1>
              </div>
            </div>

            <section className="panel">
              <div className="section-head">
                <h2>게스트 추가</h2>
                <span className={classNames("status-pill", todayMeeting && "in_progress")}>
                  {todayMeeting ? "당일 모임 확인됨" : "등록 시 모임 생성"}
                </span>
              </div>
              <div className="member-form">
                <label>
                  이름
                  <input
                    value={newMemberDraft.displayName}
                    onChange={(event) =>
                      setNewMemberDraft((draft) => ({
                        ...draft,
                        displayName: event.target.value
                      }))
                    }
                  />
                </label>
                <label>
                  전화번호
                  <input
                    inputMode="tel"
                    value={newMemberDraft.phone}
                    onChange={(event) =>
                      setNewMemberDraft((draft) => ({
                        ...draft,
                        phone: event.target.value
                      }))
                    }
                  />
                </label>
                <label>
                  게스트 기준 승률 (%)
                  <input
                    inputMode="decimal"
                    max={100}
                    min={0}
                    step={0.1}
                    type="number"
                    value={newMemberDraft.seedWinRate}
                    onChange={(event) =>
                      setNewMemberDraft((draft) => ({
                        ...draft,
                        seedWinRate: event.target.value
                      }))
                    }
                  />
                </label>
                <label>
                  성별
                  <select
                    value={newMemberDraft.gender}
                    onChange={(event) =>
                      setNewMemberDraft((draft) => ({
                        ...draft,
                        gender: event.target.value as Gender
                      }))
                    }
                  >
                    <option value="male">남성</option>
                    <option value="female">여성</option>
                    <option value="other">기타</option>
                  </select>
                </label>
              </div>
              <button className="full-button primary" disabled={busy} type="button" onClick={createMember}>
                <UserPlus size={18} />
                게스트 추가
              </button>
              {!todayMeeting && (
                <p className="helper-text">당일 모임이 없으면 게스트 추가와 함께 오늘 모임을 만들고 출석 처리합니다.</p>
              )}
            </section>

            <section className="panel">
              <div className="section-head">
                <h2>회원 목록</h2>
                <span className="count-chip">{memberManagementProfiles.length}</span>
              </div>
              <div className="member-management-groups">
                <div className="member-group">
                  <div className="member-group-head">
                    <h3>회원</h3>
                    <span className="count-chip">{memberManagementMembers.length}</span>
                  </div>
                  <div className="member-list">
                    {memberManagementMembers.map((member) => renderMemberManagementCard(member))}
                  </div>
                </div>

                {memberManagementGuests.length > 0 && (
                  <div className="member-group guest">
                    <div className="member-group-head">
                      <h3>당일 게스트</h3>
                      <span className="count-chip">{memberManagementGuests.length}</span>
                    </div>
                    <div className="member-list">
                      {memberManagementGuests.map((member) => renderMemberManagementCard(member))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {tab === "operations" && isAdmin && (
          <div className="screen">
            <div className="section-head">
              <div>
                <p className="eyebrow">관리자</p>
                <h1>경기 운영</h1>
              </div>
              <span className={classNames("status-pill", todayMeeting?.status === "active" && "in_progress")}>
                {todayMeeting?.status === "active" ? "모임 진행 중" : todayMeeting ? "모임 종료" : "모임 없음"}
              </span>
            </div>

            <div className="summary-grid">
              <div className="metric"><span>현재 출석</span><strong>{todayActiveAttendanceByMemberId.size}명</strong></div>
              <div className="metric"><span>예정·진행 경기</span><strong>{todayMatches.filter((match) => match.status === "scheduled" || match.status === "in_progress").length}건</strong></div>
              <div className="metric"><span>현재 대기</span><strong>{waitingPresentCount}명</strong></div>
            </div>

            <section className="panel">
              <div>
                <h2>대기 인원 재배정</h2>
                <p className="muted">현재 경기는 그대로 유지하고 충원 대기 자리와 아직 경기 중이 아닌 출석자를 다시 배정합니다.</p>
              </div>
              <button className="full-button primary" disabled={busy || todayMeeting?.status !== "active"} type="button" onClick={runReassignment}>
                <ClipboardList size={18} />
                재배정 실행
              </button>
            </section>

            <section className="panel">
              <div>
                <h2>현재 경기 전체 중단 후 재배정</h2>
                <p className="muted">배정 오류를 복구할 때 사용합니다. 예정·진행 경기를 제거한 뒤 현재 출석자 기준으로 전체 대진을 다시 만듭니다.</p>
              </div>
              <button className="full-button danger" disabled={busy || todayMeeting?.status !== "active"} type="button" onClick={resetAndReassign}>
                <RotateCcw size={18} />
                전체 중단 후 재배정
              </button>
            </section>

            <section className="panel">
              <div>
                <h2>당일 모임 종료</h2>
                <p className="muted">예정·진행 경기를 중단하고 현재 출석 중인 모든 참여자를 퇴장 처리합니다. 완료된 경기 결과는 유지됩니다.</p>
              </div>
              <button className="full-button danger" disabled={busy || todayMeeting?.status !== "active"} type="button" onClick={closeTodayMeeting}>
                <StopCircle size={18} />
                모임 종료 및 전원 퇴장
              </button>
            </section>
          </div>
        )}

        {tab === "monitor" && isAdmin && (
          <div className="screen">
            <div className="section-head">
              <div>
                <p className="eyebrow">관리자</p>
                <h1>코트 진행 · 전체 결과</h1>
              </div>
            </div>

            <section className="panel">
              <div className="section-head">
                <h2>코트별 진행 상황</h2>
              </div>

              <div className="test-court-grid">
                {courtProgressRows.map((row) => {
                  const match = row.inProgressMatch ?? row.nextScheduledMatch;
                  const teamA = match ? matchTeam(match.id, "A") : [];
                  const teamB = match ? matchTeam(match.id, "B") : [];
                  const canFinish = Boolean(match && isAssignedInProgress(match) && !isWaitingForPlayers(match));
                  const canReconfigure = Boolean(match && isAssignedInProgress(match) && !isWaitingForPlayers(match) &&
                    match.team_a_score === null && match.team_b_score === null);
                  const canRecordResult = Boolean(match && match.ended_at && match.team_a_score === null && match.team_b_score === null);

                  return (
                    <article className="test-court-card" key={row.courtNumber}>
                      <div className="match-head">
                        <div>
                          <p className="court-name">코트 {courtName(row.courtNumber)}</p>
                          <h3>{match ? currentMatchStatus(match) : "배정 없음"}</h3>
                        </div>
                        <span className={classNames("status-pill", match ? matchStatusClass(match) : undefined)}>{match ? currentMatchStatus(match) : "비어 있음"}</span>
                      </div>

                      <div className="match-meta">
                        <span>총 {row.totalCount}경기</span>
                        <span>진행 {row.inProgressCount}</span>
                        <span>대기 {row.scheduledCount}</span>
                        <span>종료 {row.finishedCount}</span>
                      </div>

                      {match ? (
                        <>
                          <div className="teams">
                            <div className="team-row">
                              <span className="team-label">A</span>
                              <strong className="team-name">{names(teamA)}</strong>
                            </div>
                            <div className="team-row">
                              <span className="team-label">B</span>
                              <strong className="team-name">{names(teamB)}</strong>
                            </div>
                          </div>
                          <div className="match-meta">
                            <span>라운드 {match.round_number}</span>
                            <span>시작 {formatTime(match.started_at)}</span>
                            <span>종료 {formatTime(match.ended_at)}</span>
                          </div>
                          <div className="match-actions">
                            <button className="full-button" disabled={busy || !canReconfigure} type="button" onClick={() => reconfigureMatch(match)}>
                              <RotateCcw size={18} />
                              팀 재구성
                            </button>
                            <button className="full-button danger" disabled={busy || !canFinish} type="button" onClick={() => finishMatch(match)}>
                              <StopCircle size={18} />
                              종료
                            </button>
                          </div>
                          {isWaitingForPlayers(match) && (
                            <button className="full-button" disabled={busy} type="button" onClick={() => fillMatchVacancy(match)}>
                              대기자 충원
                            </button>
                          )}
                          {isAssignedInProgress(match) && match.team_a_score === null && match.team_b_score === null && (
                            <button className="full-button" disabled={busy} type="button" onClick={() => cancelMatchAssignment(match)}>
                              배정 취소 후 재배정
                            </button>
                          )}
                          {canRecordResult && <ResultForm disabled={busy} match={match} onSave={saveResult} />}
                        </>
                      ) : (
                        <p className="empty">현재 배정된 경기가 없습니다.</p>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>

            <section className="panel">
              <div className="section-head">
                <h2>모든 경기 결과</h2>
                <div className="section-actions">
                  <span className="count-chip">{todayFinishedMatches.length}</span>
                  <button
                    className="small-button danger"
                    disabled={busy || allFinishedMatches.length === 0}
                    title="전체 경기 기록 삭제"
                    type="button"
                    onClick={deleteAllFinishedMatchRecords}
                  >
                    <Trash2 size={17} />
                    전체 삭제
                  </button>
                </div>
              </div>

              {todayFinishedMatches.length ? (
                <div className="match-list">
                  {todayFinishedMatches.map((match) => {
                    const teamA = matchTeam(match.id, "A");
                    const teamB = matchTeam(match.id, "B");
                    const minutes = elapsedMinutes(match.started_at, match.ended_at);

                    return (
                      <article className="match-card" key={match.id}>
                        <div className="match-head">
                          <div>
                            <span className="eyebrow">{formatDate(meetingDateById.get(match.meeting_id) ?? "")}</span>
                            <h3>
                              코트 {courtName(match.court_number)} · 라운드 {match.round_number}
                            </h3>
                          </div>
                          <div className="match-head-actions">
                            <span className={classNames("status-pill", "finished")}>종료</span>
                            <button
                              className="icon-button danger"
                              disabled={busy}
                              title="경기 기록 삭제"
                              type="button"
                              onClick={() => deleteMatchRecord(match)}
                            >
                              <Trash2 size={17} />
                            </button>
                          </div>
                        </div>

                        <div className="teams">
                          <div className="team-row">
                            <span className="team-label">A</span>
                            <strong className="team-name">{names(teamA)}</strong>
                          </div>
                          <div className="team-row">
                            <span className="team-label">B</span>
                            <strong className="team-name">{names(teamB)}</strong>
                          </div>
                        </div>

                        <div className="score-line">
                          <strong>
                            {match.team_a_score} : {match.team_b_score}
                          </strong>
                          <span>{matchResultLabel(match)}</span>
                        </div>

                        <div className="match-meta">
                          <span>시작 {formatTime(match.started_at)}</span>
                          <span>종료 {formatTime(match.ended_at)}</span>
                          <span>{minutes === null ? "소요 -" : `${minutes}분`}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p className="empty">기록된 경기 결과가 없습니다.</p>
              )}
            </section>
          </div>
        )}

        {tab === "test" && isAdmin && <TestConsole showToast={showToast} />}

        {tab === "courts" && isAdmin && (
          <CourtManagement
            courts={courts}
            busy={busy}
            tableReady={courtTableReady}
            onEndRental={endCourtRental}
            onStartRental={startCourtRental}
          />
        )}
      </section>

      <nav className="bottom-tabs">
        {[
          ["today", "홈", Home],
          ["results", "라이브", ClipboardList],
          ["records", "기록", FileText],
          ["ranking", "랭킹", Trophy],
          ["me", "내 정보", User]
        ].map(([key, label, Icon]) => {
          const TabIcon = Icon as typeof Home;
          return (
            <button className={tab === key ? "active" : ""} key={key as string} type="button" onClick={() => {
              if (key === "results") setLivePage("current");
              setTab(key as Tab);
            }}>
              <TabIcon size={20} />
              <span>{label as string}</span>
            </button>
          );
        })}
      </nav>

      {confirmDialog && (
        <div className="dialog-overlay" onClick={() => setConfirmDialog(null)}>
          <div className="dialog-box" onClick={(e) => e.stopPropagation()}>
            <h2>{confirmDialog.title}</h2>
            {confirmDialog.message && <p>{confirmDialog.message}</p>}
            <div className="dialog-actions">
              <button className="full-button" type="button" onClick={() => setConfirmDialog(null)}>취소</button>
              <button className="full-button danger" type="button" disabled={busy} onClick={async () => {
                const onConfirm = confirmDialog.onConfirm;
                setConfirmDialog(null);
                await onConfirm();
              }}>{confirmDialog.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}
