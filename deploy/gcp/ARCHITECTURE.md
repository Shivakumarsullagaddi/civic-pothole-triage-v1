# Pothole MRV on Google Cloud

Project `starry-agency-515919-e6`. Region `asia-south1` (Mumbai, the closest to Bengaluru).
Set up with [`setup.sh`](setup.sh); deployed by [`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml).

## Live status (2026-11-28)

| Piece | State |
|---|---|
| **Cloud Run** `pothole-mrv` | **Live:** https://pothole-mrv-3woxe2x2oa-el.a.run.app.<br>Public (`allUsers` → `roles/run.invoker`, granted once by the project owner; the deployer cannot change IAM). |
| **Cloud SQL** `mrv-pg` | **Live.** Seeded with the demo data only (the `demo-` reports, the GBA wards and offices, and the demo staff). |
| **Photos bucket** | Only the 134 dataset photos of the demo reports. |
| **Cloud Scheduler** `mrv-escalate` | **Live:** hourly at :05 IST. The test call returned 200. |
| **Cloud Armor + load balancer** | **Ready, not created.** The project's `SECURITY_POLICIES` quota is 0, and Google declined an automatic increase on 2026-11-28 (new billing account).<br>Run `setup.sh edge` once the quota is granted. Until then the app's own rate limits and `max-instances=3` protect it. |
| **Budget** | Alert `pothole-mrv`: $5, with e-mails at 50 / 90 / 100 %. |
| **After the hackathon** | `bash deploy/gcp/setup.sh teardown` deletes everything that costs money. |

```mermaid
flowchart LR
  subgraph Users
    C[Citizens<br/>phone browser]
    O[Ward officers<br/>staff portal]
    B[Builders<br/>Open API v1]
  end
  C & O & B -->|HTTPS| LB[External HTTPS load balancer<br/>+ Cloud Armor policy]
  LB --> RUN[Cloud Run: pothole-mrv<br/>FastAPI + website<br/>runs as run-api]
  RUN -->|Cloud SQL connector| SQL[(Cloud SQL<br/>PostgreSQL 17 + PostGIS)]
  RUN --> GCS1[(Bucket: photos<br/>private)]
  RUN --> SM[Secret Manager]
  RUN -. ID tokens .-> FB[Firebase Auth]
  SCH[Cloud Scheduler<br/>hourly] -->|POST /internal/escalate| LB
  GH[GitHub Actions<br/>main only] -->|Workload Identity<br/>Federation, no keys| AR[Artifact Registry]
  AR --> RUN
  RUN -->|labels| GCS2[(Bucket: labels)]
  GCS2 --> VX[Vertex AI custom training<br/>runs as vertex-trainer]
  VX --> GCS3[(Bucket: models<br/>versioned)]
  GCS3 -->|release gate passed,<br/>SHA-256 pinned| GH
```

## What runs where

| Piece | Google Cloud service | Notes |
|---|---|---|
| **API + website** | Cloud Run `pothole-mrv` | One container ([`Dockerfile`](../../Dockerfile)): React build plus FastAPI.<br>Scales to zero; at most 3 instances; 2 vCPU for the ONNX model. |
| **Database** | Cloud SQL for PostgreSQL 17 + PostGIS | Reached through the built-in Cloud SQL connector (no VPC connector).<br>The public IP has no authorized networks. |
| **Original photos** | Cloud Storage `…-mrv-photos` | Private: uniform bucket-level access, public access prevented.<br>Staff see blurred copies; originals are admin-only and every view is logged. |
| **Secrets** | Secret Manager | `mrv-secret-key`, `mrv-internal-token` and `mrv-database-url`.<br>Generated in the cloud, stored only in `asia-south1`, never printed. |
| **Images** | Artifact Registry `mrv` | Keeps the 5 newest images and deletes the rest. |
| **Edge protection** | External HTTPS load balancer + Cloud Armor `mrv-edge` | Cloud Run accepts only load-balancer traffic, so Armor cannot be bypassed. |
| **Escalation clock** | Cloud Scheduler `mrv-escalate` | Hourly `POST /internal/escalate` with the internal token.<br>The in-process timer is off on Cloud Run. |
| **Sign-in** | Firebase Authentication | Staff: email and password; citizens and developers: Google (optional).<br>The API checks ID tokens with Google's public keys; roles live in our database. |
| **Retraining (next)** | Vertex AI custom training | Trains from the human-made labels; see below. |

## Service accounts (least privilege, no key files anywhere)

| Account | Roles | Why |
|---|---|---|
| `run-api` | Project:<br>`cloudsql.client`, `logging.logWriter`, `monitoring.metricWriter`, `cloudtrace.agent`<br>Resource-scoped:<br>`storage.objectUser` on photos,<br>`storage.objectCreator` on labels,<br>`secretmanager.secretAccessor` on the 3 secrets only | What the running app needs, and nothing more. |
| `gh-deployer` | `run.developer`,<br>`artifactregistry.writer` (repo `mrv` only),<br>`storage.objectViewer` (models bucket only),<br>`iam.serviceAccountUser` on `run-api` only | Used by GitHub Actions through Workload Identity Federation. Trusted only for `Shivakumarsullagaddi/civic-pothole-triage-v1` on `refs/heads/main`. |
| `scheduler-invoker` | (`run.invoker` on the service when Cloud Run requires authentication) | The hourly escalation call. |
| `vertex-trainer` | `aiplatform.user`, `logging.logWriter`,<br>`storage.objectViewer` on labels,<br>`storage.objectAdmin` on models | Retraining only. It cannot touch photos or the database. |

## Cloud Armor policy `mrv-edge` (Standard tier)

| Priority | Rule | Action |
|---|---|---|
| 1000 | OWASP SQL injection and XSS (preconfigured `v33-stable`). The binary photo upload is excluded. | deny 403 |
| 1100 | OWASP local and remote file inclusion | deny 403 |
| 1200 | `/internal/*` without the internal token header | deny 403 |
| 2000 | `POST /api/reports`: more than 10 a minute per IP. Each report runs the CPU model. | ban for 5 minutes (429) |
| 2100 | `/api/*`: more than 300 a minute per IP | throttle (429) |
| default | everything else | allow |

The app adds its own limits behind Armor:
- **Open API:** 60 a minute without a key; 1,000 a day per free key, counted in Postgres.
- **Reports:** a per-device daily limit and a per-IP hourly limit.

Adaptive Protection needs Cloud Armor Enterprise (about $200+ a month), so it is deliberately not enabled.

## Security checklist

- **No service-account keys:** deploys are keyless (Workload Identity Federation), and the runtime uses its attached identity.
- **Safe defaults on Cloud Run:** the app refuses to start there with development defaults (secret key, internal token, insecure cookies, in-process scheduler).
- **Secrets stay in Secret Manager**, mounted as environment variables at deploy time. Nothing secret is in git or in the image.
- **Gated models:** the deploy pulls the models from the versioned models bucket and checks each SHA-256 against `models.sha256` in git. A changed model cannot slip in.
- **Private by design:** photos are never public; staff copies blur faces and plates; the public API never returns photos, device ids, reporter tracks or staff names.

## Retraining on Vertex AI (planned)

The data flywheel turns officers' work into training data:
- officer actions: acknowledge, mark fixed, dismiss;
- decided appeals;
- two-device confirmations;
- repair checks.

Each becomes a **label on the full original photo**. Photos are never cropped (AGENTS.md); fake and screen photos never become training examples.

1. **Export.** `tools/export_training_labels.py --strength human,crowd --copy-frames` writes a versioned dataset (manifest, frames and SHA-256s) to `gs://…-mrv-labels/<version>/`.
2. **Train.** A Vertex AI custom training job runs as `vertex-trainer` on a single T4 GPU, with Spot VMs to cut cost.
   - It fine-tunes the current YOLO11s on the public datasets plus the Bengaluru labels.
   - It exports ONNX to `gs://…-mrv-models/candidates/<run>/`.
3. **Gate.** `tools/harness.py gate candidate.onnx --baseline pothole_y11s_v2_640.onnx` checks the fixed test sets against the versioned thresholds in `backend/harness/gates.json`. A candidate that is worse than the live model by more than the tolerance fails.
4. **Shadow.** The deploy sets `SHADOW_MODEL_PATH`. The candidate runs beside the live model on real reports and only records agreement: `tools/harness.py shadow`.
5. **Promote.** Register the model in the Vertex AI Model Registry (labels: gates version, SHA-256), update `deploy/gcp/models.sha256` in a pull request, and deploy. Every past decision stays replayable against the model that made it, because each evidence record names the model's SHA-256.

Nothing retrains or promotes itself: each step is a person's decision, recorded in git.

## Monthly cost (approximate)

| Option | What | Cost |
|---|---|---|
| Foundation (done) | Service accounts, buckets, Artifact Registry, Secret Manager, WIF | ~$0 |
| + Cloud Run + Cloud SQL `db-f1-micro` | the running app | ~$10–14 |
| + Load balancer + Cloud Armor Standard | edge protection | ~$24 |
| Vertex AI retraining | per run, T4 Spot, ~2 hours | ~$1–2 per run |
