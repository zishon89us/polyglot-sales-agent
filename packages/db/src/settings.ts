// A tenant's setup in the database (M4 unit U8; design note
// docs/design/notes/m4-u8-tenant-setup.md). Everything here runs as the
// application role inside one tenant's scope.

import {
  type HoursPeriod,
  REQUIRED_SETTINGS,
  SETUP_SETTINGS,
  type SettingsChange,
  type SetupSetting,
} from "@polyglot-sales-agent/core";
import { VERIFIED } from "./channel.ts";
import { type Database, poolOf } from "./connect.ts";
import { type Tx, withTenant } from "./tenant.ts";

/** The eight settings as stored. The four a tenant is made without are null until they are set. */
export interface StoredSettings {
  readonly name: string;
  readonly time_zone: string;
  readonly default_language: string;
  readonly template_languages: readonly string[];
  readonly currency: string | null;
  readonly support_contact: string | null;
  readonly notification_email: string | null;
  readonly business_hours: readonly HoursPeriod[] | null;
}

/** What is asked of a tenant besides its settings before it answers: a number connected (K16). */
export const MISSING_CHANNEL = "channel";
/** And, with a number connected, credentials the channel last accepted (design note m4-u9, K16). */
export const MISSING_CHANNEL_CREDENTIALS = "channel-credentials";

export interface TenantSetup {
  readonly id: string;
  readonly pack: string;
  readonly settings: StoredSettings;
  /** The required settings that are not set, then `channel` if no number is connected, or `channel-credentials` if one is and its credentials are not verified. Empty: the tenant is answering. */
  readonly missing: readonly string[];
}

function noTenant(where: string): Error {
  return Object.assign(new Error(`${where}: no such tenant`), { code: "tenant-not-found" });
}

type Row = StoredSettings & { id: string; pack: string; connected: boolean; verified: boolean };

const period = (one: HoursPeriod): HoursPeriod => ({
  weekday: one.weekday,
  opens: one.opens,
  closes: one.closes,
});

async function read(tx: Tx, tenantId: string, lock: boolean, where: string): Promise<TenantSetup> {
  const found = await tx.query<Row>(
    `SELECT t.id, t.pack, ${SETUP_SETTINGS.map((name) => `t.${name}`).join(", ")},
            EXISTS (SELECT 1 FROM channel_accounts a WHERE a.tenant_id = t.id) AS connected,
            ${VERIFIED} AS verified
     FROM tenants t WHERE t.id = $1${lock ? " FOR NO KEY UPDATE OF t" : ""}`,
    [tenantId],
  );
  const row = found.rows[0];
  if (row === undefined) {
    throw noTenant(where);
  }
  const settings: StoredSettings = {
    name: row.name,
    time_zone: row.time_zone,
    default_language: row.default_language,
    template_languages: row.template_languages,
    currency: row.currency,
    support_contact: row.support_contact,
    notification_email: row.notification_email,
    // In one order of keys, whatever order the database keeps them in.
    business_hours: row.business_hours === null ? null : row.business_hours.map(period),
  };
  return {
    id: row.id,
    pack: row.pack,
    settings,
    missing: [
      ...REQUIRED_SETTINGS.filter((name) => settings[name] === null),
      ...(!row.connected ? [MISSING_CHANNEL] : row.verified ? [] : [MISSING_CHANNEL_CREDENTIALS]),
    ],
  };
}

/** A tenant's settings and what it still lacks to answer, read in one statement (S1). */
export function readTenantSetup(app: Database, tenantId: string): Promise<TenantSetup> {
  return withTenant(poolOf(app), tenantId, (tx) => read(tx, tenantId, false, "readTenantSetup"));
}

/** The columns a change may name: fixed here, never taken from a request. */
const COLUMNS: Readonly<Record<SetupSetting, string>> = {
  name: "text",
  time_zone: "text",
  default_language: "text",
  template_languages: "text[]",
  currency: "text",
  support_contact: "text",
  notification_email: "text",
  business_hours: "jsonb",
};

export interface SettingsSaved extends TenantSetup {
  /** The settings whose stored value is now another, in the order of `SETUP_SETTINGS`. */
  readonly changed: readonly SetupSetting[];
}

/**
 * Saves a change that `readSettingsChange` has passed (S10 to S12). One
 * transaction, whose first statement locks the tenant's row: two saves,
 * or a save and a profile load, go one after the other. The lock is
 * `FOR NO KEY UPDATE`, as an update of a setting takes: a row that
 * refers to the tenant (a message, an audit entry) is not made to wait. A setting given
 * with the value it already has is not written. If anything changed, one
 * row goes to the tenant's audit log, naming the user and the settings
 * and holding no value. What is returned is the tenant as it is after
 * the save, read in the same transaction.
 */
export function saveSettings(
  app: Database,
  tenantId: string,
  userId: string,
  change: SettingsChange,
): Promise<SettingsSaved> {
  return withTenant(poolOf(app), tenantId, async (tx) => {
    const before = await read(tx, tenantId, true, "saveSettings");
    // Hours are compared and stored with their keys in one order.
    const given: SettingsChange = {
      ...change,
      ...(change.business_hours === undefined
        ? {}
        : { business_hours: change.business_hours.map(period) }),
    };
    const changed = SETUP_SETTINGS.filter(
      (name) =>
        given[name] !== undefined &&
        JSON.stringify(given[name]) !== JSON.stringify(before.settings[name]),
    );
    if (changed.length === 0) {
      return { ...before, changed };
    }
    const values = changed.map((name) =>
      name === "business_hours" ? JSON.stringify(given[name]) : given[name],
    );
    await tx.query(
      `UPDATE tenants
       SET ${changed.map((name, index) => `${name} = $${index + 2}::${COLUMNS[name]}`).join(", ")}
       WHERE id = $1`,
      [tenantId, ...values],
    );
    await tx.query(
      `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id, details)
       VALUES ($1, 'settings.changed', 'tenant', $1, $2, $3::jsonb)`,
      [tenantId, userId, JSON.stringify({ settings: changed })],
    );
    return { ...(await read(tx, tenantId, false, "saveSettings")), changed };
  });
}
