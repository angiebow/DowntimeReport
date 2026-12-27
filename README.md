DowntimeReport is a Node.js project that analyzes factory equipment data. It has three scripts and a small REST API. downtime.js merges automatic machine status logs (status.json) with manual downtime reasons (manual_status.json). It splits each interval at midnight, lets manual entries override automatic ones where they fully cover a time slice, and totals downtime by equipment, date, and reason. oee.js computes Overall Equipment Effectiveness (availability × performance × quality) per equipment per day, using status.json and production.json. arrangement.js assigns teams to regions with monthly quotas over a 12-month schedule, following fixed-assignment and must-work-together rules from JSON files. server.js is an Express server that exposes the downtime results at /api/downtime on port 3000. 

### Prerequisites

- Clone this private repository once added as collaborator https://github.com/angiebow/Downtime-Report.git
- Or unzip this folder
- Node.js 14+ installed (check with `node -v`)
- Install node express to run the output on local REST API

---

### 1) Downtime aggregation (`downtime.js`)

**Purpose**

- Merge auto-generated status logs (`status.json`) and manual downtime reasons (`manual_status.json`).
- Split intervals at midnight boundaries so daily totals are correct.
- Resolve conflicts between auto/manual timelines (manual entries take precedence only when they fully cover a timeline slice).
- Aggregate daily downtime by Equipment → Date → Reason and print a CLI table that includes Start, End, and Total Hours.

**Inputs**

- `status.json` — automatic status events (array of objects).
- `manual_status.json` — manual overrides (array of objects).

**Example `status.json` record**

```json
{
  "equipment_id": 1,
  "start_time": "2024/12/5 03:06:15",
  "end_time": "2024/12/5 06:38:03",
  "status": "OFFLINE"
}
```

**Example `manual_status.json` record**

```json
{
  "equipment_id": 1,
  "start_time": "2024/12/5 06:00:00",
  "end_time": "2024/12/5 08:00:00",
  "status": "DOWN",
  "reason": "Material Shortage"
}
```

**Run**

```bash
node downtime.js
```

**Output (CLI table)**

- Columns: `Equipment`, `Date`, `Reason`, `Start`, `End`, `Total Occurrence (Hours)`.

---

### 2) Arrangement / Capacity assignment (`arrangement.js`)

**Purpose**

- Assign teams (or groups of teams that must work together) to regions that have finite quotas.
- Respect fixed assignments (team → region) and group collocation rules.
- Generate a 12-month schedule (configurable via `MONTHS` in the script).

**Inputs**

- `teams.json` — list of teams; each team must include `name` and `total_member`.
- `regions.json` — list of regions; each must include `name` and `quota` (capacity per month).
- `rules_region_and_team.json` — scheduling rules. Supported keys:
  - `fixed_team_in_region`: array of `{ "region": "<region>", "teams": ["Team A","Team B"] }` — forces those teams to that region.
  - `team_need_work_together`: array of `{ "teams": ["A","B",...] }` — teams that must be assigned together (unioned into a single group).
  - legacy shapes `must_together` and `fixed_assignments` are also supported for backward compatibility.

**Run**

```bash
node arrangement.js
```

---

### 3) OEE calculation (`oee.js`)

**Purpose**

- Compute Availability (A), Performance (P), Quality (Q) and OEE = A × P × Q per equipment per day.
- Uses `status.json` for machine timelines and `production.json` for production windows and counts.

**Run**

```bash
node oee.js
```

### Local Rest API
**Run**
```bash
node server.js
```
