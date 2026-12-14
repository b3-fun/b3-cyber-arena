<p align="center">
  <img src="./assets/hero-banner.png" alt="Cyber Arena on B3IQ" width="880" />
</p>

<p align="center">
  <a href="https://b3iq.org/deploy?repo=https://github.com/b3-fun/b3-cyber-arena">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/deploy-on-b3iq-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="./assets/deploy-on-b3iq-light.svg">
      <img alt="Deploy on B3IQ" src="./assets/deploy-on-b3iq-dark.svg" height="38">
    </picture>
  </a>&nbsp;&nbsp;
  <a href="https://cyber-arena.b3iq.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/try-live-demo-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="./assets/try-live-demo-light.svg">
      <img alt="Try Live Demo" src="./assets/try-live-demo-dark.svg" height="38">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://cyber-arena.b3iq.app"><b>Live App</b></a> &middot;
  <a href="#live-walkthrough">Demo</a> &middot;
  <a href="#architecture">Architecture</a> &middot;
  <a href="#b3iq-vs-external-cloud">Red vs. Blue</a> &middot;
  <a href="#quickstart">Quickstart</a> &middot;
  <a href="https://b3iq.org/platform/templates">All Templates</a>
</p>

Pits a real external Red Team service hosted on Railway (`b3-cyber-redteam-production.up.railway.app`) against a co-located 25-to-41 Firecracker microVM Blue Defense Swarm on B3IQ. In live cross-cloud battles, B3IQ boots the target snapshot, reproduces all baseline exploits, COW-forks 4 defense squads, verifies `6/6` unit tests plus `4/4` blocked exploits inside `egress: deny` kernels, and seals the live range in `0.52–0.59 s` — before Railway's first attack turn finishes its public-internet round trip.

<p align="center">
  <img src="./assets/preview.png" alt="Cyber Arena live on B3IQ — External Railway Red Team vs 25 Firecracker Blue Defense VMs" width="880" />
</p>

## Live Walkthrough

<p align="center">
  <img src="./assets/demo.gif" alt="Cyber Arena animated walkthrough — live Railway Red Team vs B3IQ Firecracker Blue Swarm on cyber-arena.b3iq.app" width="880" />
</p>

<p align="center"><em>Live cross-cloud OODA race on cyber-arena.b3iq.app: Railway Red Team probes over public HTTPS while 25 Firecracker Blue VMs patch, kernel-verify, and seal the range in ~0.56 s.</em></p>

## Architecture

<p align="center">
  <img src="./assets/architecture.png" alt="Cyber Arena B3IQ architecture" width="880" />
</p>

<p align="center"><em>Orchestrator allowlists only the external Railway Red Team host; every Firecracker sandbox runs strictly under egress: deny with guaranteed cleanup in finally.</em></p>

## B3IQ vs. External Cloud

<p align="center">
  <img src="./assets/stack-comparison.png" alt="Live Red Team (Railway) vs. Blue Defense Swarm (B3IQ)" width="880" />
</p>

<p align="center"><em>Toggle <code>Fair Fight (Equal Speed)</code> in the UI to run both sides on B3IQ speed and test pure COW swarm parallelism. Full methodology in <a href="https://github.com/b3-fun/b3-platform-benchmarks">b3-fun/b3-platform-benchmarks</a>.</em></p>

<details>
<summary><strong>View live measured Railway vs. B3IQ battle telemetry</strong></summary>

<br/>

| Live Measured Metric | B3IQ Blue Swarm (24 Agents / 25 VMs) | B3IQ 40 Mega (40 Agents / 41 VMs) | External Railway Red Team |
| :--- | :--- | :--- | :--- |
| **Time to verified live seal** | **`0.56 – 0.59 s`** | **`0.52 s`** | Beats Turn 1 (`1.02 – 1.71 s`) |
| **Average OODA turn latency** | **`311 ms`** (co-located bus) | **`286 ms`** (co-located bus) | `669 – 1,081 ms` (public WAN) |
| **Firecracker COW fork wave (8 VMs)** | **`76 – 189 ms`** (`143 ms` avg) | **`142 ms`** avg (`5×8` waves) | Single sequential container |
| **Exploits proved & sealed** | **`4/4` blocked · `6/6` tests** | **`4/4` blocked · `6/6` tests** | `0 B` exfiltrated (`egress: deny` RST) |

</details>

## Reading model receipts

Both clients request `b3iq/default` by default. If that alias returns HTTP 404 with `model_not_available`, they try `b3os/default` once within the original timeout. Other models and errors never switch. In live receipts, check the model requested on the successful attempt and the model returned by the provider. A completed run can include canned output. Check `metrics.infer_failures` and each call’s `infer_ok`.

CLI 0.3.4 checks the model grant against the node’s advertised ID. Keep `b3os/default` in `infer.models` and `uses` when deploying with that version. `B3IQ_MODEL` selects the name the app requests.

The inference estimate covers both sides at illustrative rates of $0.10 per million input tokens and $0.30 per million output tokens. It excludes VMs and hosting. Only successful calls reporting both counts contribute to `blue_cost_usd` and `red_cost_usd`. The dashboard shows the reported subtotal alongside missing and failed counts. `metrics.usage_reported` and `metrics.usage_unreported` count calls separately from failures. Older Railway responses lack usage provenance and count as unreported. Simulations and old snapshots show no estimate. Check your provider’s invoice for actual charges.

## Quickstart

```bash
# Deploy directly from GitHub on B3IQ (zero secrets required)
npx b3iq deploy https://github.com/b3-fun/b3-cyber-arena

# Local tests (runs all 4 real Python exploit + unittest suites) & offline demo
npm install && npm run typecheck && npm test
DEMO_MODE=1 npm start   # http://localhost:8000
```

<details>
<summary><strong>4 synthetic scenarios, Railway Red Team source, API & CI evals</strong></summary>

<br/>

- **4 synthetic ranges (100% isolated `egress: deny` mock Python apps — zero external targets):** `fintech-payments` (SQLi + JWT `alg:none` + negative transfer), `saas-control-plane` (cross-tenant IDOR + webhook shell injection + error token leak), `ai-agent-gateway` (prompt-injected path traversal + unallowlisted tool exec + DLP scrub), `supply-chain-ci` (tampered tarball SHA-256 + malicious `postinstall` + ambient env harvest).
- **4 Blue Defense Squads (`24` or `40` agents):** Hunters, Patchers, Verifiers, and Sentinels executing real `unittest` + exploit verification + `1.1.1.1:443` kernel `egress: deny` RST probes.
- **Self-host the external Red Team (`redteam-service/`):** Includes the standalone Node 22 + Dockerfile companion service deployed on Railway so anyone can inspect or host their own external attacker node.
- **Endpoints:** `GET /healthz`, `GET /api/meta`, `POST /api/battles`, `GET /api/battles/:id/events` (SSE), `POST /api/battles/:id/inject` (live follow-up zero-day wave), `POST /api/range/:id/probe` (live HTTPS target probe gateway), `POST /api/eval`.
- **CI evals:** `b3iq.yaml` wires `evals/cases.jsonl` against `POST /api/eval` across all 4 scenarios.

</details>

---

Apache-2.0 · Built on [B3IQ](https://b3iq.org) · [Browse all templates](https://b3iq.org/platform/templates)
