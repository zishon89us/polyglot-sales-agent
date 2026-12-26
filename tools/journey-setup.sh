#!/bin/sh
# What the operator does before anybody can sign in, for the browser
# journeys (apps/dashboard/browser/journey.browser.test.ts, and
# real.ts for the setup and users pages): a tenant, and an invitation for
# its owner. The operator's commands are run
# from here, as `dev-setup.sh` runs them, because no file of an app or a
# package may name them (ADR 0011).
#
# Usage: sh tools/journey-setup.sh <owner's address>
set -eu
node apps/ops/src/main.ts tenant create --name "Journey Clinic" --pack booking \
  --time-zone Asia/Karachi --language en --owner-email "$1" --as journey
