output "fleet_deployed" {
  value = var.deploy_fleet
}

output "project_id" {
  value = var.project_id
}

output "zone" {
  value = var.zone
}

output "fleet_public_ip" {
  description = "Static external IP of the Fleet VM (empty when no Fleet was deployed)."
  value       = var.deploy_fleet ? google_compute_address.fleet[0].address : ""
}

output "fleet_private_ip" {
  description = "Internal IP of the Fleet VM; sensors tether to this on :1443."
  value       = var.deploy_fleet ? google_compute_instance.fleet[0].network_interface[0].network_ip : ""
}

output "fleet_ui_url" {
  description = "Fleet Manager UI URL."
  value       = var.deploy_fleet ? "https://${google_compute_address.fleet[0].address}/" : ""
}

output "sensors" {
  description = "Per-sensor connection details. public_ip is the management NIC's ephemeral external IP (SSH target)."
  value = [
    for i in range(var.sensor_count) : {
      name = google_compute_instance.sensor[i].name
      # try(): empty once the deployer has removed the external IP after pairing.
      public_ip          = try(google_compute_instance.sensor[i].network_interface[0].access_config[0].nat_ip, "")
      mgmt_private_ip    = google_compute_instance.sensor[i].network_interface[0].network_ip
      monitor_private_ip = google_compute_instance.sensor[i].network_interface[1].network_ip
      # Used to remove the external IP once pairing is confirmed ("ephemeral public IP").
      zone          = google_compute_instance.sensor[i].zone
      mgmt_nic_name = google_compute_instance.sensor[i].network_interface[0].name
    }
  ]
}

output "admin_username" {
  value = var.admin_username
}

# Management network, for peering to an existing Fleet's VPC.
output "mgmt_network_self_link" {
  value = google_compute_network.mgmt.self_link
}

output "mgmt_subnet_cidr" {
  value = var.mgmt_subnet_cidr
}
