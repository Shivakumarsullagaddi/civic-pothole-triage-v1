#!/usr/bin/env bash
# Google Cloud setup for Pothole MRV. Idempotent: every step checks before it creates, so it is safe
# to re-run. Uses ONLY the gcloud configuration "mrv" (never the default one).
#
#   bash deploy/gcp/setup.sh foundation   APIs, service accounts with least-privilege roles, private
#                                         buckets, Artifact Registry, Secret Manager, keyless GitHub
#                                         deploys (Workload Identity Federation)            ~ $0 / month
#   bash deploy/gcp/setup.sh database     Cloud SQL for PostgreSQL 17 + PostGIS (db-f1-micro) ~ $10 / month
#   bash deploy/gcp/setup.sh edge         Cloud Armor policy + external HTTPS load balancer
#                                         in front of Cloud Run (Cloud Run then accepts only
#                                         load-balancer traffic, so Armor cannot be bypassed) ~ $24 / month
#   bash deploy/gcp/setup.sh scheduler    Cloud Scheduler: hourly escalation (after the first deploy)
#
# See deploy/gcp/ARCHITECTURE.md for the design.
set -euo pipefail

PROJECT=starry-agency-515919-e6
REGION=asia-south1                       # Mumbai: closest region to Bengaluru
GITHUB_REPO=Shivakumarsullagaddi/civic-pothole-triage-v1
SERVICE=pothole-mrv
AR_REPO=mrv
SQL_INSTANCE=mrv-pg
DB_NAME=pothole_mrv_v2   # v2: demo data regenerated with the current model (2026-11-28)
DB_USER=mrv_app

g() { gcloud --configuration=mrv --project="$PROJECT" --quiet "$@"; }
sa() { echo "$1@$PROJECT.iam.gserviceaccount.com"; }
say() { printf '\n== %s\n' "$*"; }
rand() { python -c "import secrets; print(secrets.token_urlsafe(${1:-48}))"; }

foundation() {
  say "Enable APIs"
  g services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com \
    artifactregistry.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
    cloudscheduler.googleapis.com aiplatform.googleapis.com compute.googleapis.com \
    cloudresourcemanager.googleapis.com logging.googleapis.com monitoring.googleapis.com cloudtrace.googleapis.com

  say "Service accounts (one job each, no keys are ever created)"
  declare -A NAMES=(
    [run-api]="Cloud Run runtime: the Pothole MRV API and website"
    [gh-deployer]="GitHub Actions deployer (keyless, Workload Identity Federation)"
    [scheduler-invoker]="Cloud Scheduler: hourly escalation call"
    [vertex-trainer]="Vertex AI custom training: retrain the pothole model from labels"
  )
  for id in "${!NAMES[@]}"; do
    g iam service-accounts describe "$(sa "$id")" >/dev/null 2>&1 ||
      g iam service-accounts create "$id" --display-name="${NAMES[$id]}"
  done

  say "Project roles (least privilege)"
  bind() { g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$(sa "$1")" --role="$2" --condition=None >/dev/null; echo "  $1 -> $2"; }
  for r in roles/cloudsql.client roles/logging.logWriter roles/monitoring.metricWriter roles/cloudtrace.agent; do bind run-api "$r"; done
  bind gh-deployer roles/run.developer
  for r in roles/aiplatform.user roles/logging.logWriter; do bind vertex-trainer "$r"; done

  say "Deployer may act as the runtime account (needed to deploy Cloud Run as run-api)"
  g iam service-accounts add-iam-policy-binding "$(sa run-api)" \
    --member="serviceAccount:$(sa gh-deployer)" --role=roles/iam.serviceAccountUser >/dev/null

  say "Private buckets (uniform access, public access prevented)"
  for b in photos labels models; do
    name="gs://$PROJECT-mrv-$b"
    g storage buckets describe "$name" >/dev/null 2>&1 ||
      g storage buckets create "$name" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
  done
  g storage buckets update "gs://$PROJECT-mrv-models" --versioning >/dev/null   # every promoted model is kept
  bb() { g storage buckets add-iam-policy-binding "gs://$PROJECT-mrv-$1" --member="serviceAccount:$(sa "$2")" --role="$3" >/dev/null; echo "  $1: $2 -> $3"; }
  bb photos run-api roles/storage.objectUser            # original photos: read/write, no bucket admin
  bb labels run-api roles/storage.objectCreator         # label exports: write only
  bb labels vertex-trainer roles/storage.objectViewer   # training reads the labels
  bb models vertex-trainer roles/storage.objectAdmin    # training writes candidate models
  bb models gh-deployer roles/storage.objectViewer      # deploys pull the gated model by SHA-256

  say "Artifact Registry (Docker), keeping the 5 newest images"
  g artifacts repositories describe "$AR_REPO" --location="$REGION" >/dev/null 2>&1 ||
    g artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION" \
      --description="Pothole MRV container images"
  policy=$(mktemp)
  cat > "$policy" <<'JSON'
[
  {"name": "keep-5-newest", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 5}},
  {"name": "delete-older", "action": {"type": "Delete"}, "condition": {"tagState": "ANY", "olderThan": "604800s"}}
]
JSON
  g artifacts repositories set-cleanup-policies "$AR_REPO" --location="$REGION" --policy="$policy" --no-dry-run >/dev/null
  rm -f "$policy"
  g artifacts repositories add-iam-policy-binding "$AR_REPO" --location="$REGION" \
    --member="serviceAccount:$(sa gh-deployer)" --role=roles/artifactregistry.writer >/dev/null

  say "Secret Manager (values generated here and never printed; stored in $REGION)"
  secret() {  # name, value (empty = create the secret without a value yet)
    g secrets describe "$1" >/dev/null 2>&1 ||
      g secrets create "$1" --replication-policy=user-managed --locations="$REGION" >/dev/null
    if [ -n "$2" ] && ! g secrets versions list "$1" --filter="state=ENABLED" --format="value(name)" | grep -q .; then
      printf '%s' "$2" | g secrets versions add "$1" --data-file=- >/dev/null
    fi
    g secrets add-iam-policy-binding "$1" --member="serviceAccount:$(sa run-api)" \
      --role=roles/secretmanager.secretAccessor >/dev/null
    echo "  $1"
  }
  secret mrv-secret-key "$(rand 48)"        # signs staff session cookies
  secret mrv-internal-token "$(rand 32)"    # protects POST /internal/escalate
  secret mrv-database-url ""                # filled by the "database" phase

  say "Workload Identity Federation: GitHub Actions on main may deploy, with no JSON key"
  number=$(g projects describe "$PROJECT" --format="value(projectNumber)")
  g iam workload-identity-pools describe github --location=global >/dev/null 2>&1 ||
    g iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
  g iam workload-identity-pools providers describe github-oidc --location=global --workload-identity-pool=github >/dev/null 2>&1 ||
    g iam workload-identity-pools providers create-oidc github-oidc --location=global --workload-identity-pool=github \
      --display-name="GitHub OIDC" --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
      --attribute-condition="assertion.repository=='$GITHUB_REPO' && assertion.ref=='refs/heads/main'"
  g iam service-accounts add-iam-policy-binding "$(sa gh-deployer)" --role=roles/iam.workloadIdentityUser \
    --member="principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/github/attribute.repository/$GITHUB_REPO" >/dev/null

  say "Done. GitHub repository variables for .github/workflows/deploy.yml (not secrets):"
  echo "  GCP_WIF_PROVIDER = projects/$number/locations/global/workloadIdentityPools/github/providers/github-oidc"
  echo "  GCP_DEPLOY_SA    = $(sa gh-deployer)"
}

database() {
  say "Cloud SQL for PostgreSQL 17 (db-f1-micro, $REGION). Takes ~10 minutes the first time."
  g sql instances describe "$SQL_INSTANCE" >/dev/null 2>&1 ||
    g sql instances create "$SQL_INSTANCE" --database-version=POSTGRES_17 --edition=ENTERPRISE \
      --tier=db-f1-micro --region="$REGION" --storage-size=10 --storage-auto-increase \
      --backup-start-time=20:30 --availability-type=zonal --assign-ip   # public IP, no authorized networks: only the Cloud SQL connector reaches it
  g sql databases describe "$DB_NAME" --instance="$SQL_INSTANCE" >/dev/null 2>&1 ||
    g sql databases create "$DB_NAME" --instance="$SQL_INSTANCE"
  if ! g sql users list --instance="$SQL_INSTANCE" --format="value(name)" | grep -qx "$DB_USER"; then
    pw=$(rand 32)
    g sql users create "$DB_USER" --instance="$SQL_INSTANCE" --password="$pw"
    url="postgresql+psycopg://$DB_USER:$pw@/$DB_NAME?host=/cloudsql/$PROJECT:$REGION:$SQL_INSTANCE"
    printf '%s' "$url" | g secrets versions add mrv-database-url --data-file=- >/dev/null
    echo "  database URL stored in Secret Manager (mrv-database-url)"
  fi
  echo "PostGIS: the app runs CREATE EXTENSION postgis on first start (tools/init_db.py logic)."
}

edge() {
  say "Cloud Armor security policy (Standard tier; Adaptive Protection needs Enterprise and is NOT enabled)"
  P=mrv-edge
  g compute security-policies describe "$P" >/dev/null 2>&1 ||
    g compute security-policies create "$P" --description="Pothole MRV edge protection"
  rule() { g compute security-policies rules describe "$1" --security-policy="$P" >/dev/null 2>&1 || g compute security-policies rules create "$1" --security-policy="$P" "${@:2}"; }
  # OWASP: SQL injection and XSS everywhere except the binary photo upload (JPEG bytes trip the WAF).
  rule 1000 --expression="(evaluatePreconfiguredWaf('sqli-v33-stable', {'sensitivity': 1}) || evaluatePreconfiguredWaf('xss-v33-stable', {'sensitivity': 1})) && !request.path.matches('^/api/reports$')" --action=deny-403 --description="OWASP SQLi/XSS"
  rule 1100 --expression="evaluatePreconfiguredWaf('lfi-v33-stable', {'sensitivity': 1}) || evaluatePreconfiguredWaf('rfi-v33-stable', {'sensitivity': 1})" --action=deny-403 --description="OWASP LFI/RFI"
  # Internal endpoints are never reachable from the internet (Cloud Scheduler uses the token header).
  rule 1200 --expression="request.path.matches('^/internal/') && !has(request.headers['x-internal-token'])" --action=deny-403 --description="internal paths"
  # Photo uploads run the CPU model: at most 10 a minute per address, then a 5-minute ban.
  rule 2000 --expression="request.path.matches('^/api/reports$') && request.method == 'POST'" --action=rate-based-ban \
    --rate-limit-threshold-count=10 --rate-limit-threshold-interval-sec=60 --ban-duration-sec=300 \
    --conform-action=allow --exceed-action=deny-429 --enforce-on-key=IP --description="report upload flood"
  # Whole API: 300 requests a minute per address (the app adds per-key quotas behind this).
  rule 2100 --expression="request.path.matches('^/api/')" --action=throttle \
    --rate-limit-threshold-count=300 --rate-limit-threshold-interval-sec=60 \
    --conform-action=allow --exceed-action=deny-429 --enforce-on-key=IP --description="API flood"

  say "External HTTPS load balancer -> serverless NEG -> Cloud Run"
  g compute addresses describe mrv-ip --global >/dev/null 2>&1 || g compute addresses create mrv-ip --global
  ip=$(g compute addresses describe mrv-ip --global --format="value(address)")
  domain="${MRV_DOMAIN:-$ip.sslip.io}"   # a real domain later: MRV_DOMAIN=potholes.example.org
  g compute network-endpoint-groups describe mrv-neg --region="$REGION" >/dev/null 2>&1 ||
    g compute network-endpoint-groups create mrv-neg --region="$REGION" --network-endpoint-type=serverless --cloud-run-service="$SERVICE"
  g compute backend-services describe mrv-backend --global >/dev/null 2>&1 || {
    g compute backend-services create mrv-backend --global --load-balancing-scheme=EXTERNAL_MANAGED
    g compute backend-services add-backend mrv-backend --global --network-endpoint-group=mrv-neg --network-endpoint-group-region="$REGION"
  }
  g compute backend-services update mrv-backend --global --security-policy="$P"
  g compute url-maps describe mrv-lb --global >/dev/null 2>&1 || g compute url-maps create mrv-lb --default-service=mrv-backend --global
  g compute ssl-certificates describe mrv-cert --global >/dev/null 2>&1 || g compute ssl-certificates create mrv-cert --domains="$domain" --global
  g compute target-https-proxies describe mrv-https --global >/dev/null 2>&1 || g compute target-https-proxies create mrv-https --url-map=mrv-lb --ssl-certificates=mrv-cert --global
  g compute forwarding-rules describe mrv-https-rule --global >/dev/null 2>&1 ||
    g compute forwarding-rules create mrv-https-rule --global --load-balancing-scheme=EXTERNAL_MANAGED --address=mrv-ip --target-https-proxy=mrv-https --ports=443
  say "Lock Cloud Run to load-balancer traffic only (Armor cannot be bypassed)"
  g run services update "$SERVICE" --region="$REGION" --ingress=internal-and-cloud-load-balancing
  echo "  https://$domain  (the Google-managed certificate takes 15-60 minutes to become active)"
}

scheduler() {
  say "Cloud Scheduler: escalate overdue potholes every hour"
  # Behind the load balancer Cloud Run accepts only load-balancer traffic, so call through it.
  if ip=$(g compute addresses describe mrv-ip --global --format="value(address)" 2>/dev/null) && [ -n "$ip" ]; then
    url="https://${MRV_DOMAIN:-$ip.sslip.io}"
  else
    url=$(g run services describe "$SERVICE" --region="$REGION" --format="value(status.url)")
  fi
  token=$(g secrets versions access latest --secret=mrv-internal-token)
  if g scheduler jobs describe mrv-escalate --location="$REGION" >/dev/null 2>&1; then
    g scheduler jobs update http mrv-escalate --location="$REGION" --schedule="5 * * * *" --uri="$url/internal/escalate" \
      --http-method=POST --update-headers="X-Internal-Token=$token" >/dev/null
  else
    g scheduler jobs create http mrv-escalate --location="$REGION" --schedule="5 * * * *" --time-zone="Asia/Kolkata" \
      --uri="$url/internal/escalate" --http-method=POST --headers="X-Internal-Token=$token" \
      --attempt-deadline=120s >/dev/null
  fi
  echo "  mrv-escalate: every hour at :05 (Asia/Kolkata)"
}

budget() {
  say "Budget alert: e-mail at 50%, 90% and 100% of the amount (an alert, not a hard cap)"
  acct=$(g billing projects describe "$PROJECT" --billing-project="$PROJECT" --format="value(billingAccountName)" | sed 's#billingAccounts/##')
  amount="${MRV_BUDGET:-5USD}"
  g billing budgets list --billing-account="$acct" --billing-project="$PROJECT" --format="value(displayName)" | grep -qx "pothole-mrv" ||
    g billing budgets create --billing-account="$acct" --billing-project="$PROJECT" --display-name="pothole-mrv" \
      --budget-amount="$amount" --filter-projects="projects/$PROJECT" \
      --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0
  echo "  budget pothole-mrv: $amount"
}

teardown() {
  say "Delete everything that costs money (keeps the free foundation: accounts, buckets, secrets)"
  g scheduler jobs delete mrv-escalate --location="$REGION" 2>/dev/null || true
  g compute forwarding-rules delete mrv-https-rule --global 2>/dev/null || true
  g compute target-https-proxies delete mrv-https --global 2>/dev/null || true
  g compute ssl-certificates delete mrv-cert --global 2>/dev/null || true
  g compute url-maps delete mrv-lb --global 2>/dev/null || true
  g compute backend-services delete mrv-backend --global 2>/dev/null || true
  g compute network-endpoint-groups delete mrv-neg --region="$REGION" 2>/dev/null || true
  g compute addresses delete mrv-ip --global 2>/dev/null || true
  g compute security-policies delete mrv-edge 2>/dev/null || true
  g run services delete "$SERVICE" --region="$REGION" 2>/dev/null || true
  g sql instances delete "$SQL_INSTANCE" 2>/dev/null || true
  echo "  Done. Left in place (free or cents): service accounts, buckets, Artifact Registry, secrets."
  echo "  To remove those too: delete the whole project in the console."
}

case "${1:-}" in
  foundation|database|edge|scheduler|budget|teardown) "$1" ;;
  *) echo "usage: bash deploy/gcp/setup.sh foundation|database|edge|scheduler|budget|teardown"; exit 2 ;;
esac
