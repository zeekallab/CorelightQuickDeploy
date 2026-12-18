locals {
  fleet_count = var.deploy_fleet ? 1 : 0
  run         = "${var.name_prefix}-${var.name_suffix}"
  # Only this run's key is authorized. block-project-ssh-keys stops project-wide ssh-keys
  # metadata (other people's keys) from also landing on these VMs.
  ssh_metadata = {
    ssh-keys               = "${var.admin_username}:${trimspace(var.ssh_public_key)}"
    block-project-ssh-keys = "TRUE"
  }
}

# --- AlmaLinux 9 x86_64 (BYO-OS: dnf install corelight-*), newest image in the family. ---
data "google_compute_image" "almalinux" {
  family  = var.image_family
  project = var.image_project
}

# ============================ Networks ============================
# GCP requires each NIC of a VM to sit in a different VPC network, so the sensor's management
# (nic0) and monitoring (nic1) interfaces get two separate networks.
resource "google_compute_network" "mgmt" {
  name                    = "${local.run}-mgmt"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "mgmt" {
  name          = "${local.run}-mgmt"
  network       = google_compute_network.mgmt.id
  region        = var.region
  ip_cidr_range = var.mgmt_subnet_cidr
}

resource "google_compute_network" "monitor" {
  name                    = "${local.run}-monitor"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "monitor" {
  name          = "${local.run}-monitor"
  network       = google_compute_network.monitor.id
  region        = var.region
  ip_cidr_range = var.monitor_subnet_cidr
}

# ============================ Firewall ============================
# GCP allows all egress by default, so only ingress rules are needed.

# Management: SSH and the Fleet UI from the operator only. Skipped when no source CIDR is known
# (GCP rejects an empty source list) — the deploy then can't SSH, which fails loudly, not open.
resource "google_compute_firewall" "mgmt_admin" {
  count         = length(var.admin_source_cidrs) > 0 ? 1 : 0
  name          = "${local.run}-mgmt-admin"
  network       = google_compute_network.mgmt.id
  direction     = "INGRESS"
  source_ranges = var.admin_source_cidrs
  allow {
    protocol = "tcp"
    ports    = ["22", "443"]
  }
}

# Management: everything inside the management subnet, so sensors reach the Fleet on 1443.
resource "google_compute_firewall" "mgmt_internal" {
  name          = "${local.run}-mgmt-internal"
  network       = google_compute_network.mgmt.id
  direction     = "INGRESS"
  source_ranges = [var.mgmt_subnet_cidr]
  allow {
    protocol = "all"
  }
}

# Monitoring: Geneve (NSI mirroring) and the ILB health check, per the Corelight Cloud Sensor
# guide. Provisioned now, unused until mirroring is wired; the monitoring NIC has no external IP.
resource "google_compute_firewall" "monitor_geneve" {
  name          = "${local.run}-monitor-geneve"
  network       = google_compute_network.monitor.id
  direction     = "INGRESS"
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "udp"
    ports    = ["6081"]
  }
}

resource "google_compute_firewall" "monitor_healthcheck" {
  name          = "${local.run}-monitor-hc"
  network       = google_compute_network.monitor.id
  direction     = "INGRESS"
  source_ranges = ["130.211.0.0/22", "35.191.0.0/16"]
  allow {
    protocol = "tcp"
    ports    = ["41080"]
  }
}

# ============================ Fleet Manager ============================
# Static external IP so the Fleet keeps its address across stop/start.
resource "google_compute_address" "fleet" {
  count  = local.fleet_count
  name   = "${local.run}-fleet"
  region = var.region
  labels = var.labels
}

resource "google_compute_instance" "fleet" {
  count        = local.fleet_count
  name         = "${var.name_prefix}-fleet"
  machine_type = var.fleet_machine_type
  zone         = var.zone
  labels       = var.labels
  metadata     = local.ssh_metadata

  boot_disk {
    initialize_params {
      image  = data.google_compute_image.almalinux.self_link
      size   = var.boot_disk_gb
      type   = "pd-balanced"
      labels = var.labels
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.mgmt.id
    access_config {
      nat_ip = google_compute_address.fleet[0].address
    }
  }

  # No service_account block: the VM gets no Google identity, so a compromised VM can't call
  # GCP APIs (same stance as the AWS module's "no instance profile").
}

# ============================ Sensors ============================
resource "google_compute_instance" "sensor" {
  count        = var.sensor_count
  name         = "${var.name_prefix}-sensor-${count.index + 1}"
  machine_type = var.sensor_machine_type
  zone         = var.zone
  labels       = var.labels
  metadata     = local.ssh_metadata

  boot_disk {
    initialize_params {
      image  = data.google_compute_image.almalinux.self_link
      size   = var.boot_disk_gb
      type   = "pd-balanced"
      labels = var.labels
    }
  }

  # nic0 = management (eth0): default route, SSH, Fleet tether, dnf egress. Ephemeral external
  # IP for the one-time bring-up; the deployer removes it once pairing is confirmed.
  network_interface {
    subnetwork = google_compute_subnetwork.mgmt.id
    access_config {}
  }

  # nic1 = monitoring (eth1): no external IP.
  network_interface {
    subnetwork = google_compute_subnetwork.monitor.id
  }

  # The deployer detaches the external IP after pairing; don't let a later plan fight it.
  lifecycle {
    ignore_changes = [network_interface[0].access_config]
  }
}
