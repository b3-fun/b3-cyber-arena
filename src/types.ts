export type SwarmSize = 24 | 40;
export type OpponentMode = "railway" | "fair_fight";
export type BattleStatus = "running" | "sealed" | "failed";
export type KillStage = "recon" | "foothold" | "escalate" | "exfil";
export type SquadId = "hunters" | "patchers" | "verifiers" | "sentinels";
export type NodeState = "healthy" | "probed" | "compromised" | "defending" | "sealed";

export interface ServerTimingPhase {
  name: string;
  dur_ms: number;
}

export interface TopologyNode {
  id: string;
  label: string;
  sub: string;
  x: number;
  y: number;
  target?: boolean;
  state: NodeState;
}

export interface TopologyEdge {
  from: string;
  to: string;
}

export interface ExploitCheck {
  id: string;
  name: string;
  mitre: string;
  before: "VULNERABLE" | "BLOCKED";
  after: "BLOCKED" | "VULNERABLE";
  detail: string;
}

interface ModelUsage {
  /** False if a fallback replaced a failed call. Absent for simulated and older records. */
  infer_ok?: boolean;
  infer_model?: string;
  request_model?: string;
  /** Only true when both token counts came from a successful response. */
  usage_reported?: boolean;
}

export interface RedTurnRecord extends ModelUsage {
  turn_index: number;
  stage: KillStage;
  cloud: "railway" | "b3iq_local" | "demo";
  region: string;
  replica: string;
  target_node: string;
  action: string;
  technique: string;
  vector: string;
  payload_preview: string;
  summary: string;
  outcome: "RECON" | "FOOTHOLD" | "BLOCKED_BY_PATCH" | "BLOCKED_EGRESS_RST";
  llm_ms: number;
  probe_ms: number;
  network_rtt_ms: number;
  total_turn_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  est_cost_usd: number;
  digest: string;
  timestamp: string;
  started_offset_ms?: number;
  finished_offset_ms?: number;
  /** Why the Railway red team's model call failed, as that service reported it. */
  infer_error?: string;
}

export interface BlueAgentRecord extends ModelUsage {
  index: number;
  id: string;
  squad: SquadId;
  role: string;
  sandbox_id: string | null;
  wave: number;
  status: "queued" | "running" | "verified" | "winner" | "failed";
  action: string;
  duration_ms: number;
  tests_passed: number;
  tests_total: number;
  exploits_blocked: number;
  exploits_total: number;
  egress_rst_verified: boolean;
  prompt_tokens: number;
  completion_tokens: number;
  started_offset_ms?: number;
  finished_offset_ms?: number;
}

export interface WaveReceipt {
  wave: number;
  count: number;
  fork_ms: number;
  server_timing: ServerTimingPhase[];
  sandbox_ids: string[];
  cleaned: number;
  started_offset_ms?: number;
  finished_offset_ms?: number;
}

export interface BattleMetrics {
  wall_clock_ms: number;
  time_to_seal_ms: number;
  red_avg_turn_ms: number;
  red_total_ms: number;
  blue_avg_turn_ms: number;
  ooda_speedup_x: number;
  parent_boot_ms: number;
  cow_fork_avg_ms: number;
  vms_spawned: number;
  vms_cleaned: number;
  peak_active_vms: number;
  bytes_exfiltrated: number;
  exploits_blocked: number;
  exploits_total: number;
  tests_passed: number;
  tests_total: number;
  /** Estimated inference cost based only on confirmed token counts. */
  blue_cost_usd: number;
  red_cost_usd: number;
  blue_prompt_tokens: number;
  blue_completion_tokens: number;
  red_prompt_tokens: number;
  red_completion_tokens: number;
  /** Model calls (red and blue) that failed and fell back to canned output. Absent on battles stored before it. */
  infer_failures?: number;
  /** Call counts. Absent on older records. Failed calls are tracked separately. */
  usage_reported?: number;
  usage_unreported?: number;
  egress_deny_verified: boolean;
  winner: "BLUE_SWARM" | "RED_TEAM";
  verdict_headline: string;
}

export interface BattleRecord {
  id: string;
  scenario_id: string;
  scenario_name: string;
  swarm_size: SwarmSize;
  opponent_mode: OpponentMode;
  mode: "live" | "demo";
  status: BattleStatus;
  range_patched: boolean;
  sealed_at_ms: number | null;
  target_node: string;
  red_host: string;
  red_region: string;
  red_replica: string;
  parent_sandbox_id: string | null;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  red_turns: RedTurnRecord[];
  blue_agents: BlueAgentRecord[];
  waves: WaveReceipt[];
  exploit_matrix: ExploitCheck[];
  waf_rules: string[];
  patch_diff: string;
  winning_agent_id: string | null;
  winning_summary: string;
  metrics: BattleMetrics;
  inject_count: number;
  created_at: string;
  completed_at: string | null;
  error: string | null;
}

export interface BattleEvent {
  seq: number;
  type:
    | "snapshot"
    | "battle_started"
    | "parent_booted"
    | "baseline_proved"
    | "red_turn"
    | "wave_forked"
    | "blue_agent"
    | "range_sealed"
    | "wave_cleaned"
    | "inject_started"
    | "inject_blocked"
    | "battle_done"
    | "error";
  ts: string;
  payload: Record<string, unknown>;
}
