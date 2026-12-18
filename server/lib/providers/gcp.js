// GCP provider. Two VPC networks (GCP needs each NIC in its own network): management = nic0
// (eth0) and monitoring = nic1 (eth1), the same order as Azure, so the default route already
// leaves via management and no routing fix is needed. BYO-OS: AlmaLinux 9 + dnf install, so the
// SSH bring-up bodies (fleet.js/sensor.js) are reused unchanged.
import { writeCredsFile, detachSensorPublicIp } from "../gcpauth.js";
import { moduleDirFor } from "./tfpaths.js";

const RESOURCE_PREFIX = "corelight";

// GCP names: lowercase letters/digits/hyphens, must START with a letter.
function gcpName(s) {
  const n = String(s || RESOURCE_PREFIX).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return /^[a-z]/.test(n) ? n : `c-${n}`;
}

// GCP labels: keys/values lowercase [a-z0-9_-], keys must start with a letter, max 63 chars.
function gcpLabels(tags) {
  const out = {};
  for (const [k, v] of Object.entries(tags || {})) {
    const key = String(k).toLowerCase().replace(/[^a-z0-9_-]/g, "_").replace(/^[^a-z]+/, "").slice(0, 63);
    if (!key) continue;
    out[key] = String(v ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 63);
  }
  return out;
}

// The two subnets: management = the first /24 of the chosen range, monitoring = the next /24.
// 10.50.0.0/16 → 10.50.0.0/24 + 10.50.1.0/24.
function subnetsFrom(cidr) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\/\d{1,2}$/.exec((cidr || "").trim());
  if (!m) return { mgmt: "10.50.0.0/24", monitor: "10.50.1.0/24" };
  const third = Number(m[3]);
  return { mgmt: `${m[1]}.${m[2]}.${third}.0/24`, monitor: `${m[1]}.${m[2]}.${Math.min(third + 1, 255)}.0/24` };
}

const ADMIN_USER = "cqdadmin";

export default {
  id: "gcp",

  moduleDir() {
    return moduleDirFor("gcp");
  },

  validateForm(form) {
    if (!form.gcpProjectId) return "A GCP project is required.";
    if (!form.gcpRegion) return "A GCP region is required.";
    if (!form.gcpZone) return "A GCP zone is required.";
    if (!String(form.gcpZone).startsWith(`${form.gcpRegion}-`)) return `Zone ${form.gcpZone} isn't in region ${form.gcpRegion}.`;
    if (!form.gcpSessionId) return "Sign in to Google Cloud first.";
    return null;
  },

  toTfvars(form, publicKey, ctx = {}) {
    const cidrs = (form.adminSourceCidrs && form.adminSourceCidrs.length)
      ? form.adminSourceCidrs
      : (form.publicIp ? [`${form.publicIp}/32`] : []);
    const nets = subnetsFrom(form.vnetCidr);
    return {
      project_id: form.gcpProjectId,
      region: form.gcpRegion,
      zone: form.gcpZone,
      name_prefix: gcpName(ctx.namePrefix || RESOURCE_PREFIX),
      // Networks/firewalls/IPs are unique per project with no resource-group isolation, so they
      // carry the run id; the readable VM names (corelight-fleet, corelight-sensor-1) don't.
      // The suffix sits after the prefix, so only the character rule applies (no leading letter).
      name_suffix: String(ctx.nameSuffix || "run").toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
      labels: gcpLabels({ "managed-by": "corelight-quick-deploy", ...(ctx.extraTags || {}) }),
      admin_username: ADMIN_USER,
      ssh_public_key: publicKey,
      admin_source_cidrs: cidrs,
      mgmt_subnet_cidr: nets.mgmt,
      monitor_subnet_cidr: nets.monitor,
      fleet_machine_type: form.fleetVmSize || "e2-standard-4",
      sensor_machine_type: form.sensorVmSize || "e2-standard-4",
      deploy_fleet: form.deployFleet !== false,
      sensor_count: Number(form.sensorCount || 1),
    };
  },

  // nic0 (eth0) = management, nic1 (eth1) = monitoring — same as Azure.
  bringUpProfile() {
    return { username: ADMIN_USER, mgmtIface: "eth0", monitorIface: "eth1" };
  },

  async authenticate(run, emit) {
    emit(run, "status", { phase: "gcp-auth" });
    emit(run, "log", { level: "info", line: "Preparing Google Cloud credentials for Terraform…" });
    const { env, email } = writeCredsFile(run, run.form.gcpSessionId);
    emit(run, "log", { level: "success", line: `Google Cloud ready — ${email || "signed in"}, project ${run.form.gcpProjectId}.` });
    return { env: { ...env, GOOGLE_PROJECT: run.form.gcpProjectId }, meta: { email, projectId: run.form.gcpProjectId } };
  },

  decorateResults(run, results) {
    if (run.providerMeta) {
      results.gcp_project = run.providerMeta.projectId;
      results.resource_group_name = `GCP project ${run.providerMeta.projectId}`;
    }
  },

  async cleanup(/* run */) { /* no-op: the credential is the operator's own sign-in */ },

  async releaseSensorPublicIp(run, sensor, emit) {
    await detachSensorPublicIp({
      sessionId: run.form.gcpSessionId,
      projectId: run.form.gcpProjectId,
      zone: sensor.zone || run.form.gcpZone,
      instance: sensor.name,
      nic: sensor.mgmt_nic_name || "nic0",
      log: (line) => emit(run, "log", { level: "info", line: `[${sensor.name}] ${line}` }),
    });
  },
};
