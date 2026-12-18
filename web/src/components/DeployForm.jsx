// The single deploy form. Kept intentionally short — most settings are defaulted.
import React, { useState } from "react";
import { CLOUD_PROVIDERS, VM_SIZES, AWS_REGIONS, AWS_INSTANCE_TYPES, GCP_REGIONS, GCP_MACHINE_TYPES } from "../constants.js";

function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export default function DeployForm({
  form, setField, onDeploy, running, stopping = false, onStop,
  azure = { status: "idle" }, onAzureLogin,
  rgs = { loading: false, error: null, list: [] }, onLoadResourceGroups,
  vmSizes = { loading: false, error: null, list: [] }, onLoadVmSizes,
  aws = { status: "idle" }, onValidateAws,
  awsRegions = { loading: false, error: null, list: [] }, onLoadAwsRegions,
  awsInstanceTypes = { loading: false, error: null, list: [] }, onLoadAwsInstanceTypes,
  awsSso = { status: "idle", accounts: [] }, onAwsSsoLogin, onSelectAwsRole,
  fleetPeer = { loading: false, error: null, info: null }, onDiscoverFleet, onConfirmPeer, onConfirmNsgOnly, onChooseSelfManaged, onCancelConnectivityChoice,
  gcp = { status: "idle", inApp: null }, onGcpLogin, onGcloudLogin,
  gcpProjects = { loading: false, error: null, list: [] }, onLoadGcpProjects,
  gcpRegions = { loading: false, error: null, list: [] },
  gcpMachineTypes = { loading: false, error: null, list: [] }, onLoadGcpMachineTypes,
  gcpCompute = { status: "ok", error: null }, onEnableGcpCompute,
}) {
  const set = (k) => (e) => setField(k, e.target.type === "checkbox" ? e.target.checked : e.target.value);
  const setFile = (k) => (e) => setField(k, e.target.files?.[0] || null);
  const cloud = form.cloud || "azure";
  const isAzure = cloud === "azure";
  const isAws = cloud === "aws";
  const isGcp = cloud === "gcp";
  // Azure and GCP both get the automated existing-Fleet connectivity options (peer / firewall).
  const autoConnect = isAzure || isGcp;
  const cloudSignedIn = isGcp ? gcp.status === "authenticated" : azure.status === "authenticated";

  // Size/instance-type picker source: live-polled sizes when we have them (only ones that are
  // available + within quota / offered in the region), otherwise the built-in fallback list.
  // SENSOR HARD FLOOR: the sensor's RKE2 + workload stack cannot schedule on <4 vCPU (deploy fails
  // with "Insufficient cpu" → corelightctl exit 6 → rollback), so sub-4-vCPU sizes are dropped from
  // the SENSOR picker. The Fleet is lighter — 2 vCPU is acceptable — so its picker keeps them.
  const MIN_SENSOR_VCPU = 4;
  const liveSizes = isGcp ? gcpMachineTypes : isAws ? awsInstanceTypes : vmSizes;
  const fallbackSizes = isGcp ? GCP_MACHINE_TYPES : isAws ? AWS_INSTANCE_TYPES : VM_SIZES;
  const mapSize = (s) => ({ value: s.name, label: `${s.name} — ${s.vCPUs} vCPU / ${Math.round(s.memoryGB)} GiB` });
  const haveLive = liveSizes.list && liveSizes.list.length;
  const fleetSizeOptions = haveLive ? liveSizes.list.map(mapSize) : fallbackSizes;
  const sensorSizeOptions = haveLive
    ? liveSizes.list.filter((s) => (s.vCPUs ?? MIN_SENSOR_VCPU) >= MIN_SENSOR_VCPU).map(mapSize)
    : fallbackSizes;
  // A picked size might not be in the given list — surface it so the <select> still shows it.
  const withCurrent = (val, options) =>
    options.some((o) => o.value === val) || !val ? options : [{ value: val, label: `${val} (not offered here)` }, ...options];

  // Warn when the existing-Fleet pairing address is a private/RFC1918 (or loopback/link-local) IP.
  // Sensors deploy into a brand-new, isolated VNet/VPC, so a private Fleet address is almost never
  // routable from them — unless the operator has set up VNet/VPC peering or a VPN to the Fleet's
  // network. (This is exactly the 172.19.0.x "Fleet's internal Docker IP" pairing trap.)
  const fleetHost = String(form.existingFleetAddr || "").trim().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const isPrivateHost = (h) =>
    /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^169\.254\./.test(h) || /^127\./.test(h) || h === "localhost";
  const fleetAddrPrivate = form.deployFleet === false && !!fleetHost && isPrivateHost(fleetHost);
  // Connectivity to an existing Fleet is a REQUIRED, explicit choice — not inferred from whether
  // the address looks public or private. A public FQDN can still sit behind an NSG/security group
  // that only admits its own network, which produces a sensor that installs cleanly and then can
  // never pair, with no error surfaced anywhere. Required whenever pairing to an existing Fleet.
  const connectivityRequired = form.deployFleet === false && !!fleetHost;
  const connectivityChosen = !!form.connectivityMode;
  // Which connectivity button is "in progress" (discovery clicked, not yet confirmed) — distinct
  // from form.connectivityMode, which only flips once the operator actually confirms.
  const [pendingMode, setPendingMode] = useState("");
  // GCP project picker search (hundreds of projects in a big org): every typed word must appear
  // in the project ID or display name. The current choice stays in the list even when the search
  // hides it, so the select never shows something other than what Deploy will use.
  const [projectSearch, setProjectSearch] = useState("");
  const projectLabel = (p) => (p.name && p.name !== p.projectId ? `${p.name} (${p.projectId})` : p.projectId);
  const searchWords = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);
  const projectMatches = (q) => gcpProjects.list.filter((p) => searchWords(q).every((w) => projectLabel(p).toLowerCase().includes(w)));
  const matchedProjects = projectMatches(projectSearch);
  const currentProject = gcpProjects.list.find((p) => p.projectId === form.gcpProjectId);
  const shownProjects = currentProject && !matchedProjects.includes(currentProject) ? [currentProject, ...matchedProjects] : matchedProjects;
  const onRetrySizes = () => (isGcp ? onLoadGcpMachineTypes?.() : isAws ? onLoadAwsInstanceTypes?.() : onLoadVmSizes?.());
  const sizesNote = liveSizes.loading
    ? <p className="muted small">Checking which sizes are available in this region…</p>
    : liveSizes.error
      ? <p className="warn small">⚠ Couldn’t load live sizes ({liveSizes.error}). Showing defaults. <button className="btn ghost" type="button" onClick={onRetrySizes}>Retry</button></p>
      : liveSizes.list && liveSizes.list.length
        ? <p className="muted small">Showing only sizes available in this region — smallest is selected by default.</p>
        : null;

  // Deploy is allowed for any enabled cloud, as long as a required connectivity choice (existing
  // Fleet) has actually been made.
  const canSubmit = CLOUD_PROVIDERS.find((c) => c.value === cloud)?.enabled && (!connectivityRequired || connectivityChosen);
  const awsCredsMissing = !form.awsUseAmbient && !(form.awsAccessKeyId && form.awsSecretAccessKey);

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); if (canSubmit) onDeploy(); }}>
      <h2>Deploy</h2>

      <Field label="Cloud provider" hint="Where the Fleet Manager and sensors will be deployed.">
        <div className="cloud-tabs">
          {CLOUD_PROVIDERS.map((c) => (
            <button
              key={c.value}
              type="button"
              className={`cloud-tab${cloud === c.value ? " active" : ""}${c.enabled ? "" : " disabled"}`}
              aria-pressed={cloud === c.value}
              onClick={() => setField("cloud", c.value)}
            >
              {c.label}
              {c.badge && <span className="pill">{c.badge}</span>}
            </button>
          ))}
        </div>
      </Field>

      {/* ---------------- Cloud-specific: auth + placement ---------------- */}
      {isAzure && (
        <>
          <div className="subpanel">
            <span className="field-label">Azure sign-in</span>
            {azure.status === "authenticated" ? (
              <>
                <p className="muted small">✓ Signed in{azure.user ? <> as <strong>{azure.user}</strong></> : null}. A short-lived service principal is created automatically at deploy time — no Azure CLI needed.</p>
                <Field label="Subscription" hint="Where the Fleet + sensors will be deployed.">
                  <select value={form.subscriptionId} onChange={set("subscriptionId")}>
                    {(azure.subscriptions || []).map((s) => (
                      <option key={s.subscriptionId} value={s.subscriptionId}>{s.displayName} ({s.subscriptionId})</option>
                    ))}
                  </select>
                </Field>
              </>
            ) : azure.status === "pending" ? (
              <p className="muted small">
                Open <a href={azure.verificationUri} target="_blank" rel="noreferrer">{azure.verificationUri}</a> and enter code <code>{azure.userCode}</code>, then finish signing in. Waiting…
              </p>
            ) : (
              <>
                <p className="muted small">Sign in with your browser (no <code>az</code> CLI required), or enter a subscription ID below if you already have <code>az login</code> active.</p>
                <button className="btn" type="button" disabled={azure.status === "starting"} onClick={() => onAzureLogin?.()}>
                  {azure.status === "starting" ? "Starting…" : "Sign in to Azure"}
                </button>
                {azure.status === "error" && <p className="warn small">⚠ {azure.error}</p>}
                <Field label="Azure subscription ID" hint="Only needed if you're relying on an existing `az login` session.">
                  <input value={form.subscriptionId} onChange={set("subscriptionId")} placeholder="00000000-0000-0000-0000-000000000000" />
                </Field>
              </>
            )}
          </div>

          <Field label="Resource group" hint="Deployed into this resource group, in its region. Don't see yours? Create it in Azure, then Refresh.">
            <div className="row-inline">
              <select value={form.existingRgName} onChange={set("existingRgName")} disabled={rgs.loading}>
                <option value="">{rgs.loading ? "Loading…" : "— select a resource group —"}</option>
                {rgs.list.map((g) => <option key={g.name} value={g.name}>{g.name} ({g.location})</option>)}
              </select>
              <button className="btn ghost" type="button" disabled={rgs.loading} onClick={() => onLoadResourceGroups?.()}>Refresh</button>
            </div>
          </Field>
          {rgs.error && <p className="warn small">⚠ {rgs.error}</p>}
          {!rgs.loading && !rgs.error && rgs.list.length === 0 && <p className="muted small">No resource groups found — check the subscription, or sign in / <code>az login</code>, then Refresh.</p>}
        </>
      )}

      {isAws && (
        <>
          <div className="subpanel">
            <span className="field-label">AWS credentials</span>
            {/* Auth mode: browser sign-in (IAM Identity Center / SSO) vs. access keys. */}
            <div className="row-inline" style={{ gap: "1rem" }}>
              <label className="check">
                <input type="radio" name="awsAuthMode" checked={form.awsAuthMode === "sso"} onChange={() => set("awsAuthMode")({ target: { value: "sso" } })} />
                <span>Sign in with browser (IAM Identity Center)</span>
              </label>
              <label className="check">
                <input type="radio" name="awsAuthMode" checked={form.awsAuthMode === "keys"} onChange={() => set("awsAuthMode")({ target: { value: "keys" } })} />
                <span>Access keys</span>
              </label>
            </div>

            {form.awsAuthMode === "sso" ? (
              <>
                <p className="muted small">Sign in once — the app discovers the AWS accounts and roles you can use, then requests short-lived credentials on your behalf. Nothing is stored; your keys never leave AWS.</p>
                <Field label="IAM Identity Center start URL" hint="Your org’s SSO portal, e.g. https://your-org.awsapps.com/start">
                  <input value={form.awsSsoStartUrl} onChange={set("awsSsoStartUrl")} autoComplete="off" placeholder="https://your-org.awsapps.com/start" />
                </Field>
                <Field label="SSO region" hint="Where your Identity Center instance is homed (often us-east-1).">
                  <input value={form.awsSsoRegion} onChange={set("awsSsoRegion")} autoComplete="off" placeholder="us-east-1" />
                </Field>
                <button className="btn" type="button" disabled={!form.awsSsoStartUrl || awsSso.status === "starting" || awsSso.status === "pending"} onClick={() => onAwsSsoLogin?.()}>
                  {awsSso.status === "starting" ? "Starting…" : awsSso.status === "pending" ? "Waiting for approval…" : "Sign in"}
                </button>

                {awsSso.status === "pending" && awsSso.userCode && (
                  <p className="muted small">
                    Approve in your browser: {" "}
                    <a href={awsSso.verificationUriComplete || awsSso.verificationUri} target="_blank" rel="noreferrer">{awsSso.verificationUri || "open sign-in page"}</a>
                    {" "}— confirm the code <strong>{awsSso.userCode}</strong>.
                  </p>
                )}
                {awsSso.status === "error" && <p className="warn small">⚠ {awsSso.error}</p>}

                {awsSso.status === "authenticated" && (
                  <>
                    {awsSso.accountsLoading && <p className="muted small">Discovering accounts…</p>}
                    {!awsSso.accountsLoading && awsSso.accounts.length > 0 && (
                      <>
                        <Field label="Account">
                          <select value={form.awsSsoAccountId} onChange={set("awsSsoAccountId")}>
                            <option value="">Select an account…</option>
                            {awsSso.accounts.map((a) => (
                              <option key={a.accountId} value={a.accountId}>{a.accountName ? `${a.accountName} (${a.accountId})` : a.accountId}</option>
                            ))}
                          </select>
                        </Field>
                        {form.awsSsoAccountId && (() => {
                          const acct = awsSso.accounts.find((a) => a.accountId === form.awsSsoAccountId);
                          const roles = acct?.roles || [];
                          return (
                            <Field label="Role">
                              <div className="row-inline">
                                <select value={form.awsSsoRoleName} onChange={set("awsSsoRoleName")}>
                                  <option value="">Select a role…</option>
                                  {roles.map((r) => <option key={r} value={r}>{r}</option>)}
                                </select>
                                <button className="btn" type="button" disabled={!form.awsSsoRoleName || awsSso.selecting} onClick={() => onSelectAwsRole?.(form.awsSsoAccountId, form.awsSsoRoleName)}>
                                  {awsSso.selecting ? "Selecting…" : "Use this role"}
                                </button>
                              </div>
                            </Field>
                          );
                        })()}
                        {awsSso.selected && <p className="muted small">✓ Using <strong>{awsSso.selected.roleName}</strong> in account {awsSso.selected.accountId}.</p>}
                      </>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                <label className="check">
                  <input type="checkbox" checked={form.awsUseAmbient} onChange={set("awsUseAmbient")} />
                  <span>Use my existing AWS profile / environment (<code>~/.aws</code>, <code>AWS_*</code> env)</span>
                </label>
                {!form.awsUseAmbient && (
                  <>
                    <p className="muted small">Paste temporary STS credentials (e.g. from <code>aws sso login</code> / the Identity Center portal). They’re used only for this deploy and are never committed or logged.</p>
                    <Field label="Access key ID"><input value={form.awsAccessKeyId} onChange={set("awsAccessKeyId")} autoComplete="off" placeholder="ASIA…" /></Field>
                    <Field label="Secret access key"><input value={form.awsSecretAccessKey} onChange={set("awsSecretAccessKey")} type="password" autoComplete="off" /></Field>
                    <Field label="Session token" hint="Required for temporary (STS) credentials."><textarea rows="2" value={form.awsSessionToken} onChange={set("awsSessionToken")} /></Field>
                  </>
                )}
              </>
            )}

            {form.awsAuthMode !== "sso" && (
              <button className="btn" type="button" disabled={aws.status === "validating" || awsCredsMissing} onClick={() => onValidateAws?.()}>
                {aws.status === "validating" ? "Validating…" : "Validate credentials"}
              </button>
            )}
            {aws.status === "valid" && <p className="muted small">✓ Valid — account <strong>{aws.account}</strong> ({aws.arn}).</p>}
            {aws.status === "error" && <p className="warn small">⚠ {aws.error}</p>}
          </div>

          <Field label="Region" hint="AWS region for the new VPC, Fleet, and sensors.">
            <div className="row-inline">
              <select value={form.awsRegion} onChange={set("awsRegion")} disabled={awsRegions.loading}>
                {(awsRegions.list && awsRegions.list.length
                  ? awsRegions.list.map((r) => ({ value: r.name, label: r.name }))
                  : AWS_REGIONS
                ).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <button className="btn ghost" type="button" disabled={awsRegions.loading} onClick={() => onLoadAwsRegions?.()}>Refresh</button>
            </div>
          </Field>
          {awsRegions.error && <p className="warn small">⚠ {awsRegions.error}</p>}

          <Field label="VPC CIDR" hint="Address space for the new VPC (management + monitoring subnets are carved from it).">
            <input value={form.vpcCidr} onChange={set("vpcCidr")} placeholder="10.50.0.0/16" />
          </Field>
        </>
      )}

      {isGcp && (() => {
        const regions = gcpRegions.list && gcpRegions.list.length ? gcpRegions.list : GCP_REGIONS;
        const zones = regions.find((r) => r.name === form.gcpRegion)?.zones || [];
        const busy = gcp.status === "starting" || gcp.status === "pending";
        return (
          <>
            <div className="subpanel">
              <span className="field-label">Google Cloud sign-in</span>
              {gcp.status !== "authenticated" ? (
                <>
                  <p className="muted small">Sign in once. The app only ever sees your account email; Google credentials stay on this machine and are used just for this deploy.</p>
                  <div className="row-inline">
                    {gcp.inApp && (
                      <button className="btn" type="button" disabled={busy} onClick={() => onGcpLogin?.()}>
                        {gcp.status === "pending" ? "Waiting for Google…" : "Sign in with Google"}
                      </button>
                    )}
                    <button className={`btn${gcp.inApp ? " ghost" : ""}`} type="button" disabled={busy} onClick={() => onGcloudLogin?.()}>Use my gcloud sign-in</button>
                  </div>
                  {gcp.status === "pending" && <p className="muted small">Finish signing in in the browser tab that just opened, then come back here.</p>}
                  {gcp.inApp === false && (
                    <p className="muted small">
                      One-time setup: install the <a href="https://cloud.google.com/sdk/docs/install" target="_blank" rel="noreferrer">Google Cloud CLI</a>,
                      run <code>gcloud auth application-default login</code> in a terminal, then click the button.
                    </p>
                  )}
                  {gcp.status === "error" && <p className="warn small">⚠ {gcp.error}</p>}
                </>
              ) : (
                <p className="ok small">✓ Signed in{gcp.email ? <> as <strong>{gcp.email}</strong></> : null}.</p>
              )}
            </div>

            <Field label="Project" hint="The GCP project the networks, Fleet, and sensors are created in.">
              {gcpProjects.list.length > 0 && (
                <>
                  <input value={projectSearch} autoComplete="off" spellCheck={false}
                    placeholder={`Search ${gcpProjects.list.length} projects — e.g. support, tam, your name`}
                    onChange={(e) => {
                      const q = e.target.value;
                      setProjectSearch(q);
                      // Narrowed past the current choice? Select the first match so Deploy uses what's on screen.
                      const m = projectMatches(q);
                      if (searchWords(q).length && m.length && !m.includes(currentProject)) setField("gcpProjectId", m[0].projectId);
                    }} />
                  <span className="field-hint">
                    {searchWords(projectSearch).length ? `${matchedProjects.length} of ${gcpProjects.list.length} match` : `${gcpProjects.list.length} projects`}
                    {gcpProjects.hiddenAppsScript ? ` · ${gcpProjects.hiddenAppsScript} auto-created Apps Script projects hidden` : ""}
                  </span>
                </>
              )}
              <div className="row-inline">
                {gcpProjects.list.length ? (
                  <select value={form.gcpProjectId} onChange={set("gcpProjectId")} disabled={gcpProjects.loading}>
                    {shownProjects.map((p) => <option key={p.projectId} value={p.projectId}>{projectLabel(p)}</option>)}
                  </select>
                ) : (
                  <input value={form.gcpProjectId} onChange={set("gcpProjectId")} placeholder="my-project-123456" autoComplete="off" />
                )}
                <button className="btn ghost" type="button" disabled={gcpProjects.loading || gcp.status !== "authenticated"} onClick={() => onLoadGcpProjects?.()}>Refresh</button>
              </div>
            </Field>
            {gcpProjects.error && <p className="warn small">⚠ {gcpProjects.error}</p>}
            {gcpCompute.status !== "ok" && (
              <div className="subpanel">
                {gcpCompute.status === "error" ? (
                  <p className="warn small">⚠ {gcpCompute.error}</p>
                ) : (
                  <p className="warn small">⚠ Compute Engine isn’t enabled in <strong>{form.gcpProjectId}</strong> yet — it has to be on before the app can create VMs. Enabling needs Owner/Editor on the project and a linked billing account.</p>
                )}
                <button className="btn" type="button" disabled={gcpCompute.status === "enabling"} onClick={() => onEnableGcpCompute?.()}>
                  {gcpCompute.status === "enabling" ? "Enabling Compute Engine… (up to a minute)" : gcpCompute.status === "error" ? "Retry" : "Enable Compute Engine"}
                </button>
              </div>
            )}

            <div className="grid2">
              <Field label="Region">
                <select value={form.gcpRegion} onChange={(e) => {
                  const r = regions.find((x) => x.name === e.target.value);
                  setField("gcpRegion", e.target.value);
                  setField("gcpZone", r?.zones?.[0] || "");
                }} disabled={gcpRegions.loading}>
                  {regions.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
                </select>
              </Field>
              <Field label="Zone" hint="The VMs run here.">
                <select value={form.gcpZone} onChange={set("gcpZone")}>
                  {zones.map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
              </Field>
            </div>
            {gcpRegions.error && <p className="warn small">⚠ {gcpRegions.error}</p>}

            <Field label="Address range" hint="Management subnet = first /24, monitoring subnet = the next /24 (each in its own VPC network, as GCP requires for multi-NIC VMs).">
              <input value={form.vnetCidr} onChange={set("vnetCidr")} placeholder="10.50.0.0/16" />
            </Field>
          </>
        );
      })()}

      {/* ---------------- Shared: sizing, Fleet, sensors ---------------- */}
      <Field label={isGcp ? "Sensor machine type" : isAws ? "Sensor instance type" : "Sensor VM size"}>
        <select value={form.sensorVmSize} onChange={set("sensorVmSize")} disabled={liveSizes.loading}>
          {withCurrent(form.sensorVmSize, sensorSizeOptions).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </Field>
      {sizesNote}

      <Field label="Number of sensors">
        <input type="number" min="0" max="20" value={form.sensorCount} onChange={set("sensorCount")} />
      </Field>

      {/* Resource naming + optional tag — kept on one row so it stays compact. */}
      <div className="grid2">
        <Field label="Virtual instance names" hint="What each machine name begins with.">
          <input value={form.namePrefix} onChange={set("namePrefix")} placeholder="corelight" />
        </Field>
        <Field label="Tag (optional)" hint="Tags every resource, e.g. owner=jsmith. Leave empty to skip.">
          <input value={form.resourceTag} onChange={set("resourceTag")} placeholder="Key=Value" />
        </Field>
      </div>
      <p className="muted small" style={{ marginTop: "-6px" }}>
        {(() => {
          const p = (form.namePrefix || "corelight").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "") || "corelight";
          return <>Instances will be named <code>{p}-fleet</code>, <code>{p}-sensor-1</code>, …</>;
        })()}
      </p>
      {isAzure && (
        <Field label="VNet CIDR" hint="Address space for the new sensor VNet — sensors land in the first /24 (e.g. 10.50.0.0/24). Change it if it overlaps your existing networks.">
          <input value={form.vnetCidr} onChange={set("vnetCidr")} placeholder="10.50.0.0/16" />
        </Field>
      )}

      <label className="check">
        <input type="checkbox" checked={form.deployFleet} onChange={set("deployFleet")} />
        <span>Deploy a Fleet Manager server (uncheck to pair sensors to an existing Fleet)</span>
      </label>

      {form.deployFleet ? (
        <>
          <Field label={isGcp ? "Fleet machine type" : isAws ? "Fleet instance type" : "Fleet VM size"} hint="Larger is better for Fleet; only sizes available in this region are listed.">
            <select value={form.fleetVmSize} onChange={set("fleetVmSize")} disabled={liveSizes.loading}>
              {withCurrent(form.fleetVmSize, fleetSizeOptions).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Fleet repo token" hint="Your Corelight fleet-stable pull token.">
            <input value={form.fleetRepoToken} onChange={set("fleetRepoToken")} type="password" autoComplete="off" />
          </Field>
          <Field label="Fleet PEM (cert + license)" hint="Combined PEM. Installed on the Fleet server; never leaves your machine except onto your cloud instance.">
            <input type="file" accept=".pem,.crt,.cer" onChange={setFile("fleetPem")} />
          </Field>
          <Field label="Community string">
            <input value={form.communityString} onChange={set("communityString")} />
          </Field>
        </>
      ) : (
        <div className="subpanel">
          <p className="muted small">Existing Fleet — sensors will pair to it. The pairing address is what the sensors reach (its <code>:1443</code>); the REST API is that host on <code>:443</code>.</p>
          <Field label="Fleet pairing address (host:port)" hint="Must be reachable from the new sensor network — a public FQDN/IP, or a private one if routing (peering/VPN) is already in place."><input value={form.existingFleetAddr} onChange={set("existingFleetAddr")} placeholder="fleet.example.com:1443" /></Field>
          {fleetAddrPrivate && form.connectivityMode !== "peer" && (
            <p className="warn small">
              ⚠ <strong>{fleetHost}</strong> is a private address. Sensors deploy into a new, isolated {isAzure ? "VNet" : "VPC"}, so they usually can’t route to it unless the connectivity choice below sets up peering (or you already have your own routing in place).
            </p>
          )}
          {/* Connectivity to this existing Fleet is REQUIRED — see connectivityRequired. Not
              gated on whether the address "looks" private: a public FQDN can still sit behind an
              NSG/security group that only admits its own network, which otherwise produces a
              sensor that installs cleanly and can never pair, with no error surfaced anywhere. */}
          {connectivityRequired && (
            <div className="subpanel" style={{ marginTop: 8 }}>
              <p className="muted small">
                <strong>How will sensors reach this Fleet?</strong> Required before deploying — picking wrong (or not at all) is how a sensor can install cleanly and then never pair.
              </p>
              {autoConnect ? (
                <>
                  <div className="grid3" style={{ marginBottom: 8 }}>
                    <button type="button" className={`btn ghost${(form.connectivityMode || pendingMode) === "peer" ? " active" : ""}`}
                      disabled={!cloudSignedIn}
                      onClick={() => { setPendingMode("peer"); if (form.connectivityMode !== "peer") onDiscoverFleet?.(fleetHost); }}>
                      {form.connectivityMode === "peer" ? "✓ " : ""}Peer automatically <em>(recommended)</em>
                    </button>
                    <button type="button" className={`btn ghost${(form.connectivityMode || pendingMode) === "nsg" ? " active" : ""}`}
                      disabled={!cloudSignedIn}
                      onClick={() => { setPendingMode("nsg"); if (form.connectivityMode !== "nsg") onDiscoverFleet?.(fleetHost); }}>
                      {form.connectivityMode === "nsg" ? "✓ " : ""}Open firewall only <em>(no peering)</em>
                    </button>
                    <button type="button" className={`btn ghost${(form.connectivityMode || pendingMode) === "self" ? " active" : ""}`}
                      onClick={() => { setPendingMode("self"); onChooseSelfManaged?.(); }}>
                      {form.connectivityMode === "self" ? "✓ " : ""}I’ll validate it myself
                    </button>
                  </div>
                  <p className="muted small">
                    <strong>Peer</strong> pairs over Fleet’s private IP, no public exposure. <strong>Open firewall only</strong> skips peering but still crosses the public internet. <strong>Validate myself</strong> is for routing (peering/VPN/ExpressRoute) you’ve already set up.
                  </p>
                  {!cloudSignedIn && pendingMode !== "self" && !form.connectivityMode && (
                    <p className="warn small">Sign in to {isGcp ? "Google Cloud" : "Azure"} (above) to discover the Fleet’s network for the first two options.</p>
                  )}
                  {!form.connectivityMode && (pendingMode === "peer" || pendingMode === "nsg") && (
                    <div style={{ marginTop: 4 }}>
                      {fleetPeer.loading && <p className="muted small">Discovering…</p>}
                      {fleetPeer.error && <p className="warn small">{fleetPeer.error}</p>}
                      {fleetPeer.info && (
                        <div>
                          <p className="muted small">
                            Found: {isGcp ? "VPC network" : "VNet"} <strong>{fleetPeer.info.vnetName}</strong>{isGcp ? <> (on VM <strong>{fleetPeer.info.instance}</strong>) in project <strong>{fleetPeer.info.vnetRg}</strong></> : <> ({(fleetPeer.info.vnetCidr || []).join(", ") || "—"}) in RG <strong>{fleetPeer.info.vnetRg}</strong></>}
                            {isGcp ? null : fleetPeer.info.nsgName ? <> · NSG <strong>{fleetPeer.info.nsgName}</strong></> : <> · <em>no NSG on the Fleet interface</em></>}.
                          </p>
                          <button type="button" className="btn ghost" onClick={() => (pendingMode === "peer" ? onConfirmPeer : onConfirmNsgOnly)?.(fleetPeer.info)}>
                            Confirm — {pendingMode === "peer" ? "peer to this Fleet on deploy" : "open this Fleet’s firewall on deploy"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {form.connectivityMode === "peer" && (form.fleetVnetId || form.gcpFleetNetwork) && (
                    <p className="ok small">
                      ✓ Will peer the sensor {isGcp ? "network" : "VNet"} to Fleet {isGcp ? "network" : "VNet"} <strong>{form.fleetVnetName}</strong>{isGcp ? <> and allow :1443 on its firewall</> : form.fleetNsgName ? <> and open NSG <strong>{form.fleetNsgName}</strong> for :1443</> : null} on deploy.{" "}
                      <button type="button" className="btn ghost" onClick={() => onCancelConnectivityChoice?.()}>Change</button>
                    </p>
                  )}
                  {form.connectivityMode === "nsg" && (form.fleetNsgId || form.gcpFleetNetwork) && (
                    <p className="ok small">
                      ✓ Will open {isGcp ? <>the firewall on Fleet network <strong>{form.gcpFleetNetworkName}</strong></> : <>Fleet NSG <strong>{form.fleetNsgName}</strong></>} for this sensor’s public IP on deploy (no peering).{" "}
                      <button type="button" className="btn ghost" onClick={() => onCancelConnectivityChoice?.()}>Change</button>
                    </p>
                  )}
                  {form.connectivityMode === "self" && (
                    <p className="ok small">
                      ✓ Connectivity to this Fleet is on you — this app won’t touch {isGcp ? "networks or firewall rules" : "VNets or NSGs"}.{" "}
                      <button type="button" className="btn ghost" onClick={() => onCancelConnectivityChoice?.()}>Change</button>
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="muted small">
                    Automated VPC peering isn’t available yet for AWS — confirm you have routing (VPC peering, Transit Gateway, VPN) to this Fleet already in place.
                  </p>
                  <label className="check">
                    <input type="checkbox" checked={form.connectivityMode === "self"} onChange={(e) => (e.target.checked ? onChooseSelfManaged?.() : onCancelConnectivityChoice?.())} />
                    <span>I’ve validated connectivity to this Fleet myself</span>
                  </label>
                </>
              )}
            </div>
          )}
          <div className="grid2">
            <Field label="Fleet admin user" hint="Auto-mints a token per sensor."><input value={form.existingFleetUser} onChange={set("existingFleetUser")} autoComplete="off" /></Field>
            <Field label="Fleet admin password"><input value={form.existingFleetPass} onChange={set("existingFleetPass")} type="password" autoComplete="off" /></Field>
          </div>
          <p className="muted small">— or, if you can’t share admin creds, paste pre-minted tokens instead —</p>
          <Field label="server_sslname" hint="Required only when pasting tokens."><input value={form.existingFleetSslname} onChange={set("existingFleetSslname")} placeholder="internal.<...>.corelight.io" /></Field>
          <Field label="Pre-minted pairing tokens" hint="One per sensor (newline/comma separated).">
            <textarea rows="3" value={form.existingFleetTokens} onChange={set("existingFleetTokens")} placeholder="token1&#10;token2" />
          </Field>
        </div>
      )}

      <Field label="Sensor package token from my.corelight.cloud" hint="Your Corelight sensor-stable pull token.">
        <input value={form.sensorRepoToken} onChange={set("sensorRepoToken")} type="password" autoComplete="off" />
      </Field>
      <Field label="Sensor version (optional)" hint="Pin to an exact release, e.g. 29.2.3. Leave blank for the repo's newest.">
        <input value={form.sensorVersion} onChange={set("sensorVersion")} placeholder="latest" />
      </Field>
      {form.sensorVersion && !/^\d+\.\d+\.\d+$/.test(form.sensorVersion.trim()) && (
        <p className="warn small" style={{ marginTop: "-10px" }}>Expected a plain version like 29.2.3 (no “v” prefix, no build suffix).</p>
      )}
      <Field label="Sensor license" hint="Applied to each sensor.">
        <input type="file" accept=".lic,.license,.txt,.json" onChange={setFile("sensorLicense")} />
      </Field>

      <div className="grid2">
        <button className="btn" type="button" disabled={running} onClick={() => onDeploy(true)}>
          Preview (plan)
        </button>
        {running ? (
          // Live deploy → the primary button becomes a red STOP that halts and tears down
          // everything created so far. Small print keeps showing it's still working.
          <button className="btn stop" type="button" onClick={() => onStop?.()} disabled={stopping} title="Stop the deployment and delete the resources it has created so far">
            <span className="stop-main">{stopping ? "STOPPING…" : "STOP"}</span>
            <span className="stop-sub">{stopping ? "cleaning up resources…" : "working… — click to stop & delete"}</span>
          </button>
        ) : (
          <button className="btn primary" type="submit" disabled={!canSubmit}>Deploy</button>
        )}
      </div>
      <p className="muted small">
        <strong>Preview</strong> runs <code>terraform plan</code> (safe, no resources). <strong>Deploy</strong> builds the {isGcp ? "two VPC networks, firewall rules," : isAws ? "VPC, subnets, security groups, Elastic IPs," : "VNet, NSG,"} Fleet + sensor instances, brings up the Fleet Manager (install → PEM → start → admin), then for each sensor mints a pairing token, installs corelight-sensor, writes <code>corelightctl.yaml</code>, and deploys + pairs it. Results show the Fleet login and each sensor’s pairing status.
      </p>
    </form>
  );
}
