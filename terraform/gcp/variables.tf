variable "project_id" {
  type        = string
  description = "GCP project to deploy into (e.g. my-project-123456)."
}

variable "region" {
  type        = string
  description = "GCP region for the subnets and static IP (e.g. us-central1)."
}

variable "zone" {
  type        = string
  description = "GCP zone for the VMs, inside var.region (e.g. us-central1-a)."
}

variable "name_prefix" {
  type        = string
  description = "Base for the VM names (corelight-fleet, corelight-sensor-1). Must start with a letter."
  default     = "corelight"
}

# GCP resource names are unique per PROJECT (networks, firewalls) or per region/zone, with no
# resource-group isolation — so everything except the readable VM names carries the run id.
variable "name_suffix" {
  type        = string
  description = "Run id appended to networks, subnets, firewall rules and the static IP so concurrent runs never collide."
}

variable "ssh_public_key" {
  type        = string
  description = "OpenSSH public key authorized on every VM (the deployer generates a per-run keypair)."
}

variable "admin_username" {
  type        = string
  description = "Linux user the SSH key is installed for (GCE creates it from the ssh-keys metadata)."
  default     = "cqdadmin"
}

variable "admin_source_cidrs" {
  type        = list(string)
  description = "Source CIDRs allowed inbound to SSH (22) and the Fleet UI (443). Defaults to the operator's detected public IP."
  default     = []
}

# GCP multi-NIC VMs need each interface in a DIFFERENT VPC network, so management and monitoring
# are two networks, each with one subnet.
variable "mgmt_subnet_cidr" {
  type        = string
  description = "CIDR for the management subnet (SSH, Fleet, sensor egress for dnf installs)."
  default     = "10.50.0.0/24"
}

variable "monitor_subnet_cidr" {
  type        = string
  description = "CIDR for the monitoring subnet (mirrored traffic only)."
  default     = "10.50.1.0/24"
}

variable "fleet_machine_type" {
  type        = string
  description = "Machine type for the Fleet Manager."
  default     = "e2-standard-4"
}

variable "sensor_machine_type" {
  type        = string
  description = "Machine type for each sensor (4+ vCPU; 32 GB RAM for ML/anomaly detection)."
  default     = "e2-standard-4"
}

variable "boot_disk_gb" {
  type        = number
  description = "Boot disk size (GB). Sensor images + Fleet need headroom over the 10 GB image default."
  default     = 128
}

variable "deploy_fleet" {
  type        = bool
  description = "Whether to create a Fleet Manager VM. If false, sensors pair to an existing Fleet."
  default     = true
}

variable "sensor_count" {
  type        = number
  description = "Number of Software Sensor VMs to create."
  default     = 1
}

variable "image_project" {
  type        = string
  description = "Project hosting the public AlmaLinux images."
  default     = "almalinux-cloud"
}

variable "image_family" {
  type        = string
  description = "Image family to boot from (newest image in the family is used)."
  default     = "almalinux-9"
}

variable "labels" {
  type        = map(string)
  description = "Labels applied to every resource that supports them (lowercase keys/values)."
  default = {
    managed-by = "corelight-quick-deploy"
  }
}
