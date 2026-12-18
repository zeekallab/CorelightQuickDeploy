// Dropdown option lists. Each starts with a SINGLE option by design (per product decision);
// adding more later = append entries here. `mlWarn` flags sizes that can't run ML/Anomaly.
// Target clouds. All three are live (Fleet + sensor bring-up wired for each).
export const CLOUD_PROVIDERS = [
  { value: "azure", label: "Microsoft Azure", enabled: true },
  { value: "aws", label: "Amazon Web Services", enabled: true },
  { value: "gcp", label: "Google Cloud", enabled: true },
];

export const REGIONS = [
  { value: "centralus", label: "Central US" },
  // more regions added here later
];

export const VM_SIZES = [
  { value: "Standard_D4s_v3", label: "Standard_D4s_v3 (4 vCPU / 16 GiB)", mlWarn: true },
  { value: "Standard_D8s_v4", label: "Standard_D8s_v4 (8 vCPU / 32 GiB)", mlWarn: false },
  { value: "Standard_D8s_v7", label: "Standard_D8s_v7 (8 vCPU / 32 GiB)", mlWarn: false },
  { value: "Standard_D16s_v7", label: "Standard_D16s_v7 (16 vCPU / 64 GiB)", mlWarn: false },
];

export const DEFAULTS = {
  cloud: "azure",
  // Base for readable resource names (→ corelight-fleet, corelight-sensor-1); customer-editable.
  namePrefix: "corelight",
  region: "centralus",
  // Pre-load fallback only — once Azure sizes are polled, both default to the smallest available.
  fleetVmSize: "Standard_D4s_v3",
  sensorVmSize: "Standard_D4s_v3",
  sensorCount: 1,
  deployFleet: true,
  communityString: "corelight",
  vnetCidr: "10.50.0.0/16",
};

// --- AWS ---
// Fallback region list shown before (or if) the live DescribeRegions call returns.
export const AWS_REGIONS = [
  { value: "us-east-1", label: "US East (N. Virginia) — us-east-1" },
  { value: "us-east-2", label: "US East (Ohio) — us-east-2" },
  { value: "us-west-2", label: "US West (Oregon) — us-west-2" },
  { value: "eu-west-1", label: "EU (Ireland) — eu-west-1" },
  { value: "eu-central-1", label: "EU (Frankfurt) — eu-central-1" },
];

// Fallback instance types (x86_64, ≥4 vCPU) shown before the live per-region lookup returns.
export const AWS_INSTANCE_TYPES = [
  { value: "m5.xlarge", label: "m5.xlarge (4 vCPU / 16 GiB)" },
  { value: "m5.2xlarge", label: "m5.2xlarge (8 vCPU / 32 GiB)" },
  { value: "c5.2xlarge", label: "c5.2xlarge (8 vCPU / 16 GiB)" },
  { value: "m5.4xlarge", label: "m5.4xlarge (16 vCPU / 64 GiB)" },
];

export const AWS_DEFAULTS = {
  region: "us-east-1",
  ssoRegion: "us-east-1", // where the IAM Identity Center instance is homed
  fleetVmSize: "m5.xlarge",
  sensorVmSize: "m5.xlarge",
  vpcCidr: "10.50.0.0/16",
};

// --- GCP ---
// Fallback region/zone list shown before (or if) the live regions call returns.
export const GCP_REGIONS = [
  { name: "us-central1", zones: ["us-central1-a", "us-central1-b", "us-central1-c", "us-central1-f"] },
  { name: "us-east1", zones: ["us-east1-b", "us-east1-c", "us-east1-d"] },
  { name: "us-east4", zones: ["us-east4-a", "us-east4-b", "us-east4-c"] },
  { name: "us-west1", zones: ["us-west1-a", "us-west1-b", "us-west1-c"] },
  { name: "europe-west1", zones: ["europe-west1-b", "europe-west1-c", "europe-west1-d"] },
];

// Fallback machine types (x86_64, ≥4 vCPU) shown before the live per-zone lookup returns.
export const GCP_MACHINE_TYPES = [
  { value: "e2-standard-4", label: "e2-standard-4 (4 vCPU / 16 GiB)" },
  { value: "e2-standard-8", label: "e2-standard-8 (8 vCPU / 32 GiB)" },
  { value: "n2-standard-8", label: "n2-standard-8 (8 vCPU / 32 GiB)" },
  { value: "e2-standard-16", label: "e2-standard-16 (16 vCPU / 64 GiB)" },
];

export const GCP_DEFAULTS = {
  region: "us-central1",
  zone: "us-central1-a",
  fleetVmSize: "e2-standard-4",
  sensorVmSize: "e2-standard-4",
};
