#!/bin/sh
# Prepares a development database: the three roles, the migrations, the
# isolation check, and a demo tenant with one receiving number, made with
# the operator's own commands. Safe to run again: it makes the tenant only
# if there is none. The number is connected again at every run: its
# credentials are checked with the stand-in and stored anew, so the
# stand-in must be up, and a first tenant that had another number is
# moved to the demo number.
# `docker-compose.yml` runs it before the product starts; locally, run it
# with the settings of `.env` in the environment.
#
# For development only: it makes a tenant nobody asked for. It refuses to
# run unless PSA_ENV says development.
set -eu

if [ "${PSA_ENV:-}" != "development" ]; then
  echo "dev-setup: PSA_ENV is not development; this script is for development only" >&2
  exit 1
fi

node packages/db/src/cli.ts bootstrap
node packages/db/src/cli.ts up
node packages/db/src/cli.ts check

ops() {
  node apps/ops/src/main.ts "$@" --as dev-setup
}

# The first tenant there is, or a new one.
tenant=$(ops tenant list | sed -n '2s/ .*//p')
if [ -z "$tenant" ]; then
  tenant=$(ops tenant create --name "Demo Clinic" --pack booking \
    --time-zone Asia/Karachi --language en | sed -n 's/^tenant created: //p')
  if [ -z "$tenant" ]; then
    echo "dev-setup: the demo tenant could not be made" >&2
    exit 1
  fi
  echo "dev-setup: made the demo tenant $tenant"
fi

# An owner to sign in to the dashboard as. The worker writes the
# invitation, link and all, to its log: no email is sent in development.
# Run again, this invites again unless the owner has a password by now.
if said=$(ops owner invite --tenant "$tenant" --owner-email owner@example.com 2>&1); then
  echo "dev-setup: invited owner@example.com; the link is in the worker's log"
else
  # Said in full: a failure that is not "has a password already" must be seen.
  echo "dev-setup: owner@example.com was not invited again: $said"
fi

# A tenant answers only once its profile is loaded. Loading it again
# changes nothing.
if ! ops profile load --tenant "$tenant" \
    --file tools/demo-profile.json >/dev/null; then
  echo "dev-setup: the demo tenant's profile could not be loaded" >&2
  exit 1
fi
echo "dev-setup: loaded the demo profile"

# The mock's page sends to this number by default. It is connected with
# the demo token, which the stand-in for the channel accepts; the command
# checks the token with the stand-in first, so the stand-in must be up.
# Run again, it checks and stores the same again: that is what was wanted.
# The stand-in may still be starting: 60 tries, a second apart. Each try
# that fails leaves its two rows in the operator's record.
number="${PSA_DEV_NUMBER_ID:-100000000000002}"
account="${PSA_DEV_BUSINESS_ACCOUNT_ID:-100000000000001}"
tries=0
while :; do
  if result=$(ops channel connect --tenant "$tenant" --channel whatsapp \
      --number-id "$number" --business-account-id "$account" \
      --token-env PSA_DEMO_ACCESS_TOKEN 2>&1); then
    echo "dev-setup: connected the number $number to the tenant $tenant, with the demo token"
    break
  fi
  tries=$((tries + 1))
  if echo "$result" | grep -q 'the channel could not be asked' && [ "$tries" -lt 60 ]; then
    sleep 1
    continue
  fi
  echo "$result" >&2
  if echo "$result" | grep -q 'the channel could not be asked'; then
    echo "dev-setup: the stand-in for the channel did not answer at PSA_WHATSAPP_BASE_URL; start it (apps/mock-whatsapp) and run this again" >&2
  fi
  exit 1
done
