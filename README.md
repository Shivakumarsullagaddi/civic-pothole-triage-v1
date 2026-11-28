# Pothole MRV

### Potholes get reported. Ours get fixed, and proved.

**Measure → Report → Verify** for all 369 wards of the Greater Bengaluru Authority (GBA).

| | |
|---|---|
| **Live app** | https://pothole-mrv-3woxe2x2oa-el.a.run.app |
| **Demo video (2 min)** | https://www.youtube.com/watch?v=Y_TAhRSCeTc |
| **Try it as an officer** | Open [`/staff`](https://pothole-mrv-3woxe2x2oa-el.a.run.app/staff) and tap **Demo officer** |
| **Open API docs** | https://pothole-mrv-3woxe2x2oa-el.a.run.app/docs |
| **Built with** | Gemini (Google Antigravity + Gemini API) · Cloud Run · Cloud SQL + PostGIS · Firebase · our own YOLO11 model |
| **Hackathon** | Kaggle "Gemini 4 Sprints – Bangalore Edition" |

## Why it exists

- **Priya, a citizen:**
  - Her pothole complaint was marked **"Closed"**, and the pothole was still there.
  - She doesn't know which of 369 ward offices is responsible.
  - She can't prove the closure was false.
- **Ravi, a ward engineer:**
  - He gets the same pothole five times, plus old photos and photos taken off a screen.
  - When he does fix one, he can't prove it.
- **The city** can't see which areas are being ignored, and nobody trusts the numbers.

The pain is not reporting a pothole. **It is that nobody can prove anything.**

## One rule

> **A pothole is closed only when a new citizen photo proves the road is fixed.**

Citizens photograph a pothole with their phone.
1. The system checks the photo is genuine.
2. Our own AI model finds and measures the pothole.
3. The pothole goes to the right GBA ward office, with a deadline.

Missed deadlines escalate on their own. A repair counts only when a new citizen photo shows the pothole is gone.

Every decision is sealed in an **MRV evidence record**: the fingerprints (SHA-256) of the photos, the exact model and rules that decided, and the result. Anyone can check a seal; staff can replay any report and get the identical decision again.

| MRV step | For a pothole | Evidence kept |
|---|---|---|
| **Measure** | Photo checks, detection, severity | SHA-256 of every frame, model file + SHA-256, rules version, confidence, trust score |
| **Report** | Route to the ward office, deadline, escalation | Ward data version, office, deadline policy, every status change |
| **Verify** | A later citizen photo confirms or reopens the repair | Repair check result, chained to the earlier record |

### The life of a pothole

```mermaid
stateDiagram-v2
  direction LR
  state "Claimed fixed (clock stops, not closed)" as ClaimedFixed
  state "Verified fixed" as VerifiedFixed
  state "Reopened in public as falsely closed" as Reopened
  [*] --> Open: citizen photo confirmed
  Open --> Acknowledged: ward office
  Open --> Escalated: deadline missed
  Acknowledged --> Escalated: deadline missed
  Escalated --> Escalated: ward, zone, corporation, GBA
  Open --> ClaimedFixed: office marks fixed
  Acknowledged --> ClaimedFixed: office marks fixed
  Escalated --> ClaimedFixed: office marks fixed
  ClaimedFixed --> VerifiedFixed: citizen photo, road smooth
  ClaimedFixed --> Reopened: citizen photo, pothole still there
  Reopened --> ClaimedFixed: office marks fixed again
  VerifiedFixed --> [*]
```

### How every report is checked

```mermaid
flowchart TD
  A["Citizen: 3 live frames + location<br/>no app, no account"] --> F{"Fake-photo checks"}
  F -->|"photo of a screen, reused photo,<br/>impossible travel, outside GBA"| X["Not accepted<br/>reason shown to the citizen"]
  F -->|genuine| Y["Our YOLO11s model finds and measures it<br/>about 0.25 s on an ordinary CPU"]
  Y -->|sure| W["Right ward office out of 369 (PostGIS)<br/>deadline by severity"]
  Y -->|unsure| H["Held: waits for a second citizen"]
  Y -->|no pothole| N["No pothole"]
  H -->|second report| W
  X -.->|"Ask a person to check"| P["Officer decides with a written reason<br/>the citizen sees the answer"]
  H -.-> P
  N -.-> P
  W --> D["Duplicates within 15–30 m merged"]
  W --> B["Staff see copies with faces and number plates blurred<br/>originals: admin only, every opening logged"]
  D --> S["Sealed evidence record<br/>photo fingerprints, model, rules, result"]
  S --> V["Anyone: Verify seal<br/>Staff: Replay gives the identical result"]
```

## One front door, three audiences

- **Landing page** (`/`): what the problem is, how Measure → Report → Verify fixes it, live numbers,
  the learning loop and the model's measured accuracy, with one door per audience.
- **Citizen app** (`/report`, phone-first): Report, Map, My reports, Ledger. No account needed;
  optional Google sign-in shows your reports on every device. English and ಕನ್ನಡ.
- **Staff portal** (`/staff`): Work queue, Reports, Appeals, System & versions, Staff accounts.
  Built for ward officers on phones as well as desks. Staff sign in with Firebase email + password;
  roles live in our own database.
- **Developer portal** (`/developers`): the free Open API v1, keys, a live "try it" console.

Everything updates live (Server-Sent Events): new reports and status changes appear without refreshing.

## Open API for builders (`/api/v1`)

Read-only civic data, free. It never returns photos, device ids, reporters' tracks or staff names.

| Endpoint | What it gives you |
|---|---|
| `GET /api/v1/potholes` | GeoJSON; filter by `status`, `ward` + `corporation`, `overdue`, `bbox` |
| `GET /api/v1/potholes/{id}` | Deadline, escalation, public timeline, and its evidence records |
| `GET /api/v1/records/{sha256}` | A public evidence record, found by its seal |
| `GET /api/v1/records/{sha256}/verify` | Recomputes the seal: proof the decision was not changed afterwards |
| `GET /api/v1/wards/lookup?lat=&lng=` | Which of the 369 GBA wards and offices is responsible |
| `GET /api/v1/stats`, `/stats/fairness` | Live city numbers, and open/overdue/fixed per city corporation |
| `GET /api/v1/model` | The model and rules deciding right now, with measured accuracy |

Limits:
- **Without a key:** 60 requests a minute.
- **With a free key:** 1,000 a day. Create the key on `/developers` after Google sign-in. It is shown once, and only its SHA-256 is stored.
- **Every response** carries `X-RateLimit-Limit` / `X-RateLimit-Remaining`.

Errors use RFC 9457 `application/problem+json` with a stable `code`. Interactive reference: `/docs`.

```bash
curl -H "X-API-Key: mrv_live_…" "https://<host>/api/v1/potholes?status=open&limit=20"
```

## Features

| | |
|---|---|
| **Snap & send** | Live camera capture (3-frame burst) + GPS; the ward and its office are shown before sending. |
| **Location only when reporting** | The app asks for location only when you start a report and stores only the pothole's spot. No GPS? Drop a pin on the map or search a ward; a gallery photo can use its own GPS. Those reports are held for one more confirmation, and only live GPS can verify a repair. |
| **Fake-photo check (on/off)** | A local phone/laptop/TV detector (COCO YOLO11n, ~15 ms on CPU) catches a pothole picture shown on a screen; a moiré check catches screens that fill the frame. Admins switch it with the shield toggle; every change is logged and changes the rules version. |
| **Fake-report resistance** | Reused photos (perceptual hash), photos of screens (moiré), staged frames, impossible GPS and device history lower the trust score; unsure reports wait for a second, independent report. |
| **Own AI detector** | YOLO11s trained on Kaggle, exported to ONNX, runs on a plain CPU with fixed settings. No external AI service. |
| **Deterministic & replayable** | Fixed ONNX threads and settings, thresholds as versioned data (`rules-…` hash), model SHA-256 recorded. "Replay" re-runs the stored frames and shows whether the result is identical. |
| **Sealed evidence records** | Canonical JSON with its own SHA-256; later changes (appeals, confirmations, deletions) are appended and chained to the previous hash. |
| **People decide unclear cases** | Citizens can appeal "no pothole" / "held" / "not accepted"; a staff member overturns or upholds it with a written reason, and the citizen sees the decision. |
| **Privacy** | Photos are never public. Staff see copies with faces and number plates blurred; only admins can open an original, and each opening is logged. Public pages never show staff names. |
| **Fairness** | Open, overdue and verified-fixed potholes per city corporation on the public ledger. |
| **Duplicate merging & routing** | Reports within 15–30 m merge; PostGIS matches the 369 GBA wards and their offices. |
| **Deadlines & escalation** | Deadline by severity; overdue potholes move ward office → zone → city corporation → GBA, hourly. |
| **Repair verification** | A new photo at a "fixed" pothole confirms the repair or reopens it as falsely closed. |
| **English / ಕನ್ನಡ** | One tap switches the whole citizen app to Kannada (Noto Sans Kannada); ward and office names come from the GBA's own Kannada names, never machine-translated. A test fails the build if any screen text has no Kannada entry. |
| **Staff portal for the field** | Ward officers on phones get a bottom navigation bar (a rail on tablets), work cards with one-tap Directions and Acknowledge, a "Nearest first" sort that asks for location only when chosen, full-screen details with the next action pinned under the thumb, and 48 px touch targets. |
| **Training labels for later** | Office actions, decided appeals, two-device confirmations and repair checks are stored as labels on the full original photos, ready for a later retraining run on Kaggle. Nothing retrains automatically. |

## Model results (held-out test photos, YOLO11s v2 at the 45% confirm level)

| Test | Previous model | Current model |
|---|---|---|
| Lane markings & manholes wrongly flagged | 8.8% | **1.8%** |
| Close-up potholes confirmed | 63% | **71%** |
| Dashcam potholes confirmed (India) | 31% | **39%** |
| Pothole-free close-ups wrongly confirmed | 1 of 103 | 6 of 103 |

Validation: precision 0.72, recall 0.61, mAP50 0.685. The public "How the AI works" page
lists these numbers and the known limits.

### The learning loop

```mermaid
flowchart LR
  A["Officer decisions, decided appeals,<br/>two-citizen confirmations, repair checks"] --> L["Training labels on the<br/>full original photos"]
  L --> T["Retrain<br/>Kaggle GPU today, Vertex AI next"]
  T --> G{"Release gate<br/>5 fixed checks"}
  G -->|passes| M["New model ships<br/>its SHA-256 is in every seal"]
  G -->|fails| K["Today's model stays"]
```

Fake photos never become training examples, and nothing retrains automatically.

## Architecture on Google Cloud

```mermaid
flowchart LR
  subgraph People
    C["Citizens<br/>phone browser"]
    O["Ward officers and admins<br/>staff portal"]
    B["Builders and newsrooms<br/>Open API v1"]
  end
  subgraph GCP["Google Cloud, asia-south1"]
    RUN["Cloud Run: pothole-mrv<br/>React app + FastAPI<br/>scales to zero"]
    subgraph AI["Inside the container, on CPU (ONNX Runtime)"]
      Y["YOLO11s pothole detector"]
      SD["YOLO11n screen detector<br/>+ moire check"]
      BL["OpenCV face and plate blur"]
    end
    SQL[("Cloud SQL<br/>PostgreSQL 17 + PostGIS<br/>369 ward maps, reports, seals")]
    PH[("Cloud Storage<br/>private photos")]
    LB[("Cloud Storage<br/>training labels")]
    SM["Secret Manager"]
    SCH["Cloud Scheduler<br/>hourly escalation"]
    AR["Artifact Registry"]
  end
  FB["Firebase Authentication"]
  GH["GitHub Actions<br/>CI + keyless deploy"]
  C --> RUN
  O --> RUN
  B --> RUN
  RUN --- AI
  RUN --> SQL
  RUN --> PH
  RUN --> LB
  SM -. secrets .-> RUN
  SCH -->|"POST /internal/escalate"| RUN
  FB -. ID tokens checked .-> RUN
  GH -->|"Workload Identity Federation, no key files"| AR
  AR --> RUN
```

- **No paid AI service at runtime:** every decision comes from our own models inside the container, so photos never leave the system and Replay is exact.
- **Least privilege:** each service account has only the roles it needs, and there are no key files anywhere.
- **Cost:** about $10–15 a month for the whole city.

Service accounts, costs and the Vertex AI plan are in [deploy/gcp/ARCHITECTURE.md](deploy/gcp/ARCHITECTURE.md).

## How we used Gemini

Gemini built and tested Pothole MRV with us. **The running app does not call Gemini.** Our pothole decisions must replay identically and photos must stay private, so the decisions come from our own small model.

```mermaid
flowchart LR
  D["Design<br/>Google Stitch"] --> C["Write code<br/>Gemini in Google Antigravity"]
  C --> T["133 automated tests<br/>GitHub Actions"]
  T --> R["Deploy<br/>Cloud Run"]
  R --> Q["Live end-to-end tests and judge-style reviews<br/>Antigravity browser agents"]
  Q -->|bugs found| C
  M["Model training<br/>Kaggle GPU"] --> T
  C -.-> M
  R --> V["Demo video<br/>Gemini API"]
```

| Where | Gemini | What it did |
|---|---|---|
| **Code** | Gemini 4 in Google Antigravity | Wrote and refactored the backend, the citizen app and the staff portal with us. |
| **Testing and validation** | Antigravity agents (Gemini 4 Hydrogen, Carbon, Neon) with their own browser | Ran the deployed site end to end as citizens and officers, reviewed it as hackathon judges, and ran manual test rounds. Every bug they found was fixed and covered by a test. |
| **Model training** | Gemini 4 in Google Antigravity | Helped build the Kaggle training, dataset-preparation and evaluation scripts and the release gate (`backend/tools/`, `kaggle/`). |
| **Design** | Google Stitch | Explored the citizen and staff screens. |
| **Demo video** | Gemini API: `gemini-4-neon` (storyboard and prompts), `gemini-omni-1.2-flash` (street scenes), Lyria (music), `gemini-3.8-flash-tts` (voice-over) | The street scenes are labelled "AI-generated scene"; every app screen is a real recording. |

## Running locally: the same pieces

```
Phone / laptop browser ──► Vite dev server (React app, HTTPS)
                              │  /api, /health, /api/live (SSE)
                              ▼
                           FastAPI ──► PostgreSQL 18 + PostGIS   reports, potholes, wards, staff,
                              │                                  evidence, labels, tombstones
                              ├──► local photo store             full original frames (never changed)
                              ├──► ONNX Runtime (CPU)            pothole detector
                              └──► OpenCV                        face / number-plate blur for staff
Firebase Auth ◄── sign-in in the browser; the API checks ID tokens with Google's public keys
```

**Stack:** Python 3.13, FastAPI, SQLAlchemy + GeoAlchemy2, PostgreSQL/PostGIS, ONNX Runtime,
OpenCV · React 19 + TypeScript + Vite, MapLibre GL with OpenStreetMap tiles · Firebase
Authentication. On Google Cloud: Cloud Run, Cloud SQL, Cloud Storage, Secret Manager, Cloud
Scheduler, Artifact Registry and (next) Vertex AI. Cloud Armor is ready in `setup.sh edge` but not
switched on: the project's security-policy quota is 0.

## Project structure

```
backend/
  app/            API, report pipeline, integrity checks, lifecycle, MRV records (mrv.py),
                  privacy blur (privacy.py), training labels (labels.py), Firebase checks
  tests/          pytest suite (needs a throwaway PostGIS database)
  tools/          datasets, training, evaluation, seeding, users, evidence backfill, label export
frontend/src/
  citizen/        citizen app: report, map, my reports, ledger, MRV record, how the AI works
  staff/          staff portal: sign-in, queue, reports, appeals, accounts, system
kaggle/           remote GPU training job generator (Kaggle CLI)
```

## Run locally (Windows)

Needs Python 3.13, Node 24, PostgreSQL 18 with PostGIS.

```powershell
# one-time setup
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
copy .env.example .env                                # set DATABASE_URL, SECRET_KEY, Firebase values
.venv\Scripts\python tools\init_db.py                 # database + PostGIS
.venv\Scripts\python tools\seed_wards.py --download   # 369 GBA wards
cd ..\frontend
npm install
```

Firebase: create a web app in the Firebase console, enable **Email/Password** and **Google**
sign-in, then:

- `backend/.env`: `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` (the public web key), and
  `DEMO_LOGIN=true` for local demos only.
- `frontend/.env.local`: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
  `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`.

```powershell
# every time: two terminals
cd backend;  .venv\Scripts\uvicorn.exe app.main:app --reload --host 0.0.0.0 --port 8000
cd frontend; npm run dev
```

Open `https://localhost:5173` for the citizen app and `https://localhost:5173/staff` for staff
(accept the self-signed certificate once). With `DEMO_LOGIN=true` the sign-in page shows
**Demo admin** and **Demo officer** buttons; from there, add real staff under *Staff accounts*
(this also creates their Firebase sign-in). API docs: `http://localhost:8000/docs`.

The model files (`backend/models/*.onnx`) are not stored in git. Train the pothole detector with
`backend/tools/train_detector.py` or the Kaggle job in `kaggle/` and set `MODEL_PATH`; export the
fake-photo screen detector with `.venv-train\Scripts\python tools\export_screen_model.py`.
Without it the moiré check still runs.

### One-off tools

```powershell
cd backend
.venv\Scripts\python tools\backfill_evidence.py                      # evidence records for older reports
.venv\Scripts\python tools\export_training_labels.py --backfill      # labels from history + dataset manifest
.venv\Scripts\python tools\export_training_labels.py --strength human,crowd --copy-frames
```

The export writes `data/labels/<version>/manifest.jsonl` and `summary.json`: one line per
labelled report, pointing at the full original frames by storage key and SHA-256. Pothole
labels carry the model's boxes as pseudo-boxes marked `needs_box_review`.

## Evaluation and replay harness

A model decides only after it passes the release gate. Every check uses the complete original
frames (never crops).

```powershell
cd backend
# 1. Release gate: fixed test sets and versioned thresholds in harness/gates.json (exit 1 = must not ship)
.venv\Scripts\python tools\harness.py gate models\candidate.onnx --baseline models\pothole_y11s_v2_640.onnx
# 2. Bulk replay: re-run stored reports; shows every decision a candidate would change,
#    and with --strict proves that reports decided by the live model replay identically
.venv\Scripts\python tools\harness.py replay --since-days 30 --strict
.venv\Scripts\python tools\harness.py replay --model models\candidate.onnx
# 3. Shadow mode: set SHADOW_MODEL_PATH=models\candidate.onnx; the candidate runs beside the live
#    model on real reports and only records agreement. Then summarise:
.venv\Scripts\python tools\harness.py shadow
```

| Gate (at the 45% confirm level) | Limit | Live model |
|---|---|---|
| Close-up potholes confirmed | ≥ 0.68 | 0.707 |
| Pothole-free close-ups wrongly confirmed | ≤ 0.07 | 0.058 |
| Close-up box AP50 | ≥ 0.65 | 0.683 |
| Dashcam potholes confirmed (India) | ≥ 0.37 | 0.393 |
| Lane markings and manholes wrongly flagged | ≤ 0.025 | 0.018 |

Note: the validation mAP50 of 0.685 is dominated by close-up photos; on Indian dashcam footage the
box-level AP50 is 0.389, which is why dashcam recall has its own gate.

CI (`.github/workflows/ci.yml`) runs the backend tests against a real PostGIS database and the
frontend type-check, lint, unit tests (including the Kannada coverage test) and build on every push;
each green build of `main` keeps the ready-to-serve website as a downloadable artifact. The release gate needs the model
files and test images, which are not in git, so it runs locally.

## Deploy on Google Cloud

The design, service accounts, Cloud Armor rules, costs and the Vertex AI retraining plan are in
[deploy/gcp/ARCHITECTURE.md](deploy/gcp/ARCHITECTURE.md).

```bash
bash deploy/gcp/setup.sh foundation   # APIs, least-privilege service accounts, private buckets, Artifact Registry,
                                      # Secret Manager, keyless GitHub deploys (Workload Identity Federation)
bash deploy/gcp/setup.sh database     # Cloud SQL for PostgreSQL + PostGIS
```

Then on GitHub, open **Actions → Deploy to Cloud Run → Run workflow**. It:
- pulls the gated models and checks their SHA-256;
- builds the image and pushes it to Artifact Registry;
- deploys to Cloud Run;
- smoke-tests `/health` and `/api/v1`.

Afterwards:

```bash
bash deploy/gcp/setup.sh scheduler    # hourly escalation through Cloud Scheduler
bash deploy/gcp/setup.sh edge         # HTTPS load balancer + Cloud Armor (needs security-policy quota); Cloud Run then accepts only its traffic
```

## Tests

```powershell
cd backend
$env:TEST_DATABASE_URL = "postgresql+psycopg://postgres:PASSWORD@localhost:5432/pothole_test"  # never the app DB
.venv\Scripts\python -m pytest -q
cd ..\frontend; npm test   # frontend unit tests (Vitest)
```

## Data sources and licence notices

- RDD2022 road damage dataset (India, Japan, Czech Republic, United States), CC BY 4.0.
- Kaggle pothole image sets used for training: CC0-1.0, MIT, Apache-2.0 and DbCL-1.0 licensed.
- GBA ward boundaries (December 2025), public data of the Greater Bengaluru Authority.
- Map tiles © OpenStreetMap contributors.
- Training uses the Ultralytics library (AGPL-3.0); the app runs exported ONNX models with ONNX Runtime.
- Face and number-plate detection for the staff blur uses the Haar cascades bundled with OpenCV.
- The fake-photo screen detector is the COCO-pretrained YOLO11n from Ultralytics (AGPL-3.0), exported to ONNX.

## Team

Built by **Shivakumarsullagaddi**.
