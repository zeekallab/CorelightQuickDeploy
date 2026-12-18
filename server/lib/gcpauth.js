// GCP auth + discovery — the peer of azureauth.js / awssso.js.
//
// Sign-in: Google doesn't allow the device-code flow for the cloud-platform scope, so this uses
// the standard installed-app flow instead: open Google's consent page in the browser, Google
// redirects back to this app's own loopback server (127.0.0.1), and we swap the code for tokens
// (PKCE-protected). Secrets never reach the frontend — it only sees the account email.
//
// Either way we end up with an "authorized_user" credential (client id/secret + refresh token):
//   - in-app sign-in: built from our OAuth client + the refresh token Google returned
//   - fallback: the operator's own ~/.config/gcloud/application_default_credentials.json
//     (from `gcloud auth application-default login`)
// Terraform's google provider reads that same JSON via GOOGLE_APPLICATION_CREDENTIALS and
// refreshes tokens itself, so a teardown hours later keeps working.
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/cloud-platform"];
const COMPUTE = "https://compute.googleapis.com/compute/v1";
const CRM = "https://cloudresourcemanager.googleapis.com/v1";

// The app's OAuth client ("Desktop app" type). Google treats a desktop client secret as
// non-confidential (it ships inside the app either way), but it still stays out of the public
// repo: it's injected at build time or set in the environment for dev.
// Sources, first match wins: env vars (dev), then server/lib/gcp-oauth.json (gitignored; written
// by CI from repo secrets at build time). That file is Google's own "Download JSON" format.
export function oauthClient() {
  const id = process.env.CQD_GCP_OAUTH_CLIENT_ID || "";
  const secret = process.env.CQD_GCP_OAUTH_CLIENT_SECRET || "";
  if (id && secret) return { id, secret };
  try {
    const j = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "gcp-oauth.json"), "utf8"));
    const c = j.installed || j;
    if (c.client_id && c.client_secret) return { id: c.client_id, secret: c.client_secret };
  } catch { /* not configured in this build */ }
  return null;
}

// Where `gcloud auth application-default login` writes its credential.
function adcPath() {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) return process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const base = process.platform === "win32"
    ? join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "gcloud")
    : join(homedir(), ".config", "gcloud");
  return join(base, "application_default_credentials.json");
}

// sessionId → { status: "pending"|"authenticated"|"error", error, verifier, state, redirectUri,
//               cred: {type, client_id, client_secret, refresh_token}, accessToken, expiresAt, email }
const sessions = new Map();
// OAuth `state` → sessionId, so the callback finds its session.
const byState = new Map();

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// Begin an in-app sign-in. Returns the Google consent URL for the UI to open.
export function startGoogleLogin({ redirectUri } = {}) {
  const client = oauthClient();
  if (!client) {
    throw new Error("In-app Google sign-in isn't configured in this build. Use the gcloud fallback: run `gcloud auth application-default login`, then pick \"Use my gcloud sign-in\".");
  }
  const sessionId = randomUUID();
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(16));
  sessions.set(sessionId, { status: "pending", error: null, verifier, state, redirectUri, cred: null, accessToken: null, expiresAt: 0, email: null });
  byState.set(state, sessionId);
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    access_type: "offline", // ask for a refresh token
    prompt: "consent",      // ...every time, so we always get one back
  }).toString();
  return { sessionId, authUrl: url.toString() };
}

// Handle Google's redirect back to /api/gcp/oauth/callback. Returns a short message for the page.
export async function completeGoogleLogin({ state, code, error } = {}) {
  const sessionId = byState.get(state);
  const s = sessionId && sessions.get(sessionId);
  if (!s) return { ok: false, message: "This sign-in link has expired. Go back to Corelight Quick Deploy and click Sign in again." };
  byState.delete(state);
  if (error || !code) {
    s.status = "error";
    s.error = error === "access_denied" ? "Sign-in was cancelled." : `Google sign-in failed: ${error || "no code returned"}`;
    return { ok: false, message: s.error };
  }
  const client = oauthClient();
  try {
    const tok = await postForm(TOKEN_URL, {
      client_id: client.id, client_secret: client.secret, code,
      code_verifier: s.verifier, redirect_uri: s.redirectUri, grant_type: "authorization_code",
    });
    if (!tok.refresh_token) throw new Error("Google didn't return a refresh token.");
    s.cred = { type: "authorized_user", client_id: client.id, client_secret: client.secret, refresh_token: tok.refresh_token };
    s.accessToken = tok.access_token;
    s.expiresAt = Date.now() + (tok.expires_in || 3600) * 1000;
    s.email = emailFromIdToken(tok.id_token);
    s.status = "authenticated";
    return { ok: true, message: `Signed in${s.email ? ` as ${s.email}` : ""}. You can close this tab and return to Corelight Quick Deploy.` };
  } catch (e) {
    s.status = "error";
    s.error = String(e?.message || e);
    return { ok: false, message: s.error };
  }
}

// Use the operator's existing gcloud ADC instead of the in-app flow. Creates a session from it.
export async function useGcloudCredentials() {
  const p = adcPath();
  if (!existsSync(p)) {
    throw new Error("No gcloud sign-in found. Run `gcloud auth application-default login` (installs with the Google Cloud CLI), then try again.");
  }
  let cred;
  try { cred = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error(`Couldn't read ${p}.`); }
  if (cred.type !== "authorized_user" || !cred.refresh_token) {
    throw new Error(`${p} isn't a user sign-in (type "${cred.type}"). Run \`gcloud auth application-default login\`.`);
  }
  const sessionId = randomUUID();
  const s = { status: "authenticated", error: null, cred: { type: cred.type, client_id: cred.client_id, client_secret: cred.client_secret, refresh_token: cred.refresh_token }, accessToken: null, expiresAt: 0, email: null };
  sessions.set(sessionId, s);
  await accessToken(sessionId); // proves the credential still works
  s.email = await tokenEmail(s.accessToken);
  return { sessionId, email: s.email };
}

export function getGoogleLoginStatus(sessionId) {
  const s = sessions.get(sessionId);
  if (!s) return { status: "unknown" };
  return { status: s.status, error: s.error, email: s.email };
}

// A valid access token for the session, refreshed when under 5 minutes remain.
export async function accessToken(sessionId) {
  const s = sessions.get(sessionId);
  if (!s || s.status !== "authenticated" || !s.cred) throw new Error("Sign in to Google Cloud first.");
  if (s.accessToken && s.expiresAt - Date.now() > 5 * 60 * 1000) return s.accessToken;
  try {
    const tok = await postForm(TOKEN_URL, {
      client_id: s.cred.client_id, client_secret: s.cred.client_secret,
      refresh_token: s.cred.refresh_token, grant_type: "refresh_token",
    });
    s.accessToken = tok.access_token;
    s.expiresAt = Date.now() + (tok.expires_in || 3600) * 1000;
    return s.accessToken;
  } catch (e) {
    const msg = String(e?.message || e);
    if (/invalid_grant/i.test(msg)) {
      s.status = "error";
      s.error = "Your Google sign-in has expired or was revoked. Sign in again.";
      throw new Error(s.error);
    }
    throw e;
  }
}

// Write the session's credential to the gitignored run workspace for Terraform. Mode 0600,
// never logged. Returns the env to merge into every terraform spawn.
export function writeCredsFile(run, sessionId) {
  const s = sessions.get(sessionId);
  if (!s?.cred) throw new Error("Sign in to Google Cloud first.");
  const path = join(run.dir, "gcp-credentials.json");
  writeFileSync(path, JSON.stringify(s.cred, null, 2), { mode: 0o600 });
  return { env: { GOOGLE_APPLICATION_CREDENTIALS: path }, email: s.email };
}

// ---------------------------------------------------------------- discovery (for the UI)

export async function listProjects(sessionId) {
  const token = await accessToken(sessionId);
  const out = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ filter: "lifecycleState:ACTIVE", pageSize: "500", ...(pageToken ? { pageToken } : {}) });
    const d = await getJson(`${CRM}/projects?${q}`, token);
    for (const p of d.projects || []) out.push({ projectId: p.projectId, name: p.name, number: p.projectNumber });
    pageToken = d.nextPageToken || "";
  } while (pageToken);
  // Google auto-creates a hidden "sys-<digits>" project for every Apps Script in a Workspace org
  // (hundreds in a big org). Nobody deploys VMs into those, so keep them out of the picker.
  const isAppsScript = (p) => /^sys-\d+$/.test(p.projectId);
  const visible = out.filter((p) => !isAppsScript(p)).sort((a, b) => a.projectId.localeCompare(b.projectId));
  return { projects: visible, hiddenAppsScript: out.length - visible.length };
}

// Regions with their zones, only ones that are UP.
export async function listRegions(sessionId, projectId) {
  const token = await accessToken(sessionId);
  const d = await getJson(`${COMPUTE}/projects/${enc(projectId)}/regions`, token);
  return (d.items || [])
    .filter((r) => r.status === "UP")
    .map((r) => ({ name: r.name, zones: (r.zones || []).map((z) => z.split("/").pop()).sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Machine types for the size pickers: general-purpose/compute families, 2+ vCPU, smallest first.
// Same {name, vCPUs, memoryGB} shape as the Azure/AWS size lists.
const FAMILIES = /^(e2|n2|n2d|n4|c3|c3d|c4)-(standard|highmem|highcpu)-\d+$/;
export async function listMachineTypes(sessionId, projectId, zone) {
  const token = await accessToken(sessionId);
  const d = await getJson(`${COMPUTE}/projects/${enc(projectId)}/zones/${enc(zone)}/machineTypes?maxResults=500`, token);
  return (d.items || [])
    .filter((m) => FAMILIES.test(m.name) && m.guestCpus >= 2 && m.guestCpus <= 32 && !m.deprecated)
    .map((m) => ({ name: m.name, vCPUs: m.guestCpus, memoryGB: m.memoryMb / 1024 }))
    .sort((a, b) => a.vCPUs - b.vCPUs || a.memoryGB - b.memoryGB || a.name.localeCompare(b.name));
}

// Turn on the Compute Engine API in a project (needs serviceusage.services.enable — Owner or
// Editor — and a linked billing account). Waits for the long-running operation to finish.
export async function enableComputeApi(sessionId, projectId) {
  const token = await accessToken(sessionId);
  const SU = "https://serviceusage.googleapis.com/v1";
  let op;
  try {
    op = await sendJson("POST", `${SU}/projects/${enc(projectId)}/services/compute.googleapis.com:enable`, token, {});
  } catch (e) {
    throw friendlyEnableError(e, projectId);
  }
  for (let i = 0; i < 90 && op && !op.done; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    op = await getJson(`${SU}/${op.name}`, token);
  }
  if (op?.error) throw friendlyEnableError(new Error(op.error.message || "enable failed"), projectId);
  if (op && !op.done) throw new Error("Still enabling Compute Engine — wait a minute and click Retry.");
  return { enabled: true };
}

function friendlyEnableError(e, projectId) {
  const msg = String(e?.message || e);
  if (/billing/i.test(msg)) {
    const err = new Error(`Project ${projectId} has no billing account linked, which Google requires before Compute Engine can be turned on. Link one under Billing in the Cloud Console, or pick a different project.`);
    err.code = "BILLING_REQUIRED";
    return err;
  }
  if (/permission|PERMISSION_DENIED|403/i.test(msg)) {
    const err = new Error(`You don't have permission to enable APIs in ${projectId}. Ask a project Owner/Editor to enable the Compute Engine API, or pick a different project.`);
    err.code = "ENABLE_DENIED";
    return err;
  }
  return e;
}

// ---------------------------------------------------------------- post-deploy actions

// "Ephemeral public IP": remove a sensor's external IP once pairing is confirmed. The sensor
// only needed inbound reachability for its one-time SSH install. Idempotent.
export async function detachSensorPublicIp({ sessionId, projectId, zone, instance, nic = "nic0", log } = {}) {
  const token = await accessToken(sessionId);
  const base = `${COMPUTE}/projects/${enc(projectId)}/zones/${enc(zone)}/instances/${enc(instance)}`;
  const vm = await getJson(base, token);
  const ni = (vm.networkInterfaces || []).find((n) => n.name === nic);
  const ac = ni?.accessConfigs?.[0];
  if (!ac) { log?.("Sensor's public IP was already removed — nothing to do."); return; }
  const op = await sendJson("POST", `${base}/deleteAccessConfig?${new URLSearchParams({ accessConfig: ac.name, networkInterface: nic })}`, token);
  await waitZoneOp(token, projectId, zone, op);
  log?.("Removed the sensor's public IP — it now has no inbound network path.");
}

// ---------------------------------------------------------------- existing-Fleet connectivity

// Find the Fleet's VPC network from its internal IP (any zone in the project).
export async function discoverFleetNetwork({ sessionId, projectId, fleetIp } = {}) {
  const token = await accessToken(sessionId);
  const ip = String(fleetIp || "").trim();
  if (!ip) throw new Error("Fleet internal IP is required.");
  const d = await getJson(`${COMPUTE}/projects/${enc(projectId)}/aggregated/instances?maxResults=500`, token);
  for (const scope of Object.values(d.items || {})) {
    for (const vm of scope.instances || []) {
      const ni = (vm.networkInterfaces || []).find((n) => n.networkIP === ip);
      if (ni) {
        return { fleetIp: ip, instance: vm.name, networkSelfLink: ni.network, networkName: ni.network.split("/").pop(), projectId };
      }
    }
  }
  throw new Error(`No VM with internal IP ${ip} found in project ${projectId}. Is the Fleet in this project?`);
}

// Peer the run's management network to the Fleet's network (both directions — GCP peering only
// becomes ACTIVE once both sides exist) and allow 1443 from the sensor subnet on the Fleet
// network. Returns what to remove on rollback.
export async function peerSensorToFleet({ sessionId, sensorNetwork, sensorCidr, fleet, runId, log } = {}) {
  const token = await accessToken(sessionId);
  const pA = `cqd-${runId}-to-fleet`;
  const pB = `cqd-${runId}-to-sensors`;
  await addPeering(token, sensorNetwork, pA, fleet.networkSelfLink);
  log?.("Peered sensor network → Fleet network.");
  await addPeering(token, fleet.networkSelfLink, pB, sensorNetwork);
  log?.("Peered Fleet network → sensor network.");
  const fw = await allowFleet1443(token, fleet, `cqd-${runId}-allow-1443`, [sensorCidr], log);
  return { peerings: [{ network: sensorNetwork, name: pA }, { network: fleet.networkSelfLink, name: pB }], firewall: fw };
}

// "Open the firewall only" mode: allow 1443 on the Fleet network from each sensor's public IP.
export async function openFleetFirewallForSensorIps({ sessionId, fleet, sensorIps, runId, log } = {}) {
  const token = await accessToken(sessionId);
  const ips = (sensorIps || []).filter(Boolean).map((ip) => `${ip}/32`);
  if (!ips.length) return null;
  return allowFleet1443(token, fleet, `cqd-${runId}-allow-1443-public`, ips, log);
}

// Reverse peerSensorToFleet / openFleetFirewallForSensorIps. Best-effort; never throws. The
// sensor side of the peering dies with its network on `terraform destroy`; removing it here
// first is harmless and keeps the order clean.
export async function removeFleetConnectivity({ sessionId, created, log } = {}) {
  if (!created) return;
  let token;
  try { token = await accessToken(sessionId); } catch (e) { log?.(`(cleanup) ${String(e?.message || e)}`); return; }
  for (const p of created.peerings || []) {
    try {
      await sendJson("POST", `${p.network}/removePeering`, token, { name: p.name });
      log?.(`Removed network peering ${p.name}.`);
    } catch (e) { log?.(`(cleanup) peering ${p.name}: ${String(e?.message || e)}`); }
  }
  if (created.firewall) {
    try {
      await sendJson("DELETE", created.firewall.selfLink, token);
      log?.(`Removed Fleet firewall rule ${created.firewall.name}.`);
    } catch (e) { log?.(`(cleanup) firewall ${created.firewall.name}: ${String(e?.message || e)}`); }
  }
}

async function addPeering(token, network, name, peerNetwork) {
  try {
    const op = await sendJson("POST", `${network}/addPeering`, token, {
      networkPeering: { name, network: peerNetwork, exchangeSubnetRoutes: true },
    });
    await waitGlobalOp(token, op);
  } catch (e) {
    if (!/already exists/i.test(String(e?.message || e))) throw e;
  }
}

async function allowFleet1443(token, fleet, name, sources, log) {
  const project = fleet.networkSelfLink.match(/projects\/([^/]+)/)[1];
  const url = `${COMPUTE}/projects/${enc(project)}/global/firewalls`;
  try {
    const op = await sendJson("POST", url, token, {
      name, network: fleet.networkSelfLink, direction: "INGRESS", sourceRanges: sources,
      allowed: [{ IPProtocol: "tcp", ports: ["1443"] }],
      description: "Corelight Quick Deploy: softsensor pairing (1443) to the existing Fleet",
    });
    await waitGlobalOp(token, op);
  } catch (e) {
    if (!/already exists/i.test(String(e?.message || e))) throw e;
  }
  log?.(`Opened the Fleet network for 1443 from ${sources.join(", ")}.`);
  return { name, selfLink: `${url}/${name}` };
}

// ---------------------------------------------------------------- HTTP helpers

const enc = encodeURIComponent;

async function postForm(url, fields) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error_description || d.error || `HTTP ${r.status}`);
  return d;
}

async function getJson(url, token) {
  return sendJson("GET", url, token);
}

async function sendJson(method, url, token, body) {
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let d = {};
  try { d = text ? JSON.parse(text) : {}; } catch { /* non-JSON body */ }
  if (!r.ok) {
    const msg = d.error?.message || text || `HTTP ${r.status}`;
    // A fresh project starts with Compute Engine off. Tag it so the UI can offer an Enable button
    // instead of showing Google's raw message.
    const reason = (d.error?.details || []).find((x) => x.reason)?.reason || "";
    if ((reason === "SERVICE_DISABLED" || /has not been used in project|is disabled/i.test(msg)) && /compute\.googleapis\.com|Compute Engine API/i.test(msg)) {
      const err = new Error("Compute Engine isn't enabled in this project yet.");
      err.code = "COMPUTE_API_DISABLED";
      throw err;
    }
    if (/has not been used in project|is disabled/i.test(msg) && /cloudresourcemanager/i.test(msg)) {
      throw new Error("Project listing needs the Cloud Resource Manager API enabled on the app's OAuth project. Type your project ID instead.");
    }
    throw new Error(`Google Cloud API ${method} failed: ${msg}`);
  }
  return d;
}

async function waitZoneOp(token, projectId, zone, op) {
  if (!op?.name) return;
  await pollOp(token, `${COMPUTE}/projects/${enc(projectId)}/zones/${enc(zone)}/operations/${enc(op.name)}`);
}

async function waitGlobalOp(token, op) {
  if (!op?.selfLink) return;
  await pollOp(token, op.selfLink);
}

async function pollOp(token, url) {
  for (let i = 0; i < 60; i++) {
    const o = await getJson(url, token);
    if (o.status === "DONE") {
      if (o.error?.errors?.length) throw new Error(o.error.errors.map((e) => e.message).join("; "));
      return;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Timed out waiting for a Google Cloud operation to finish.");
}

function emailFromIdToken(idToken) {
  try { return JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8")).email || null; } catch { return null; }
}

async function tokenEmail(token) {
  try {
    const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${enc(token)}`);
    const d = await r.json();
    return d.email || null;
  } catch { return null; }
}
