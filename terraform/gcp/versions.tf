terraform {
  required_version = ">= 1.5"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

# Credentials come from the environment: GOOGLE_OAUTH_ACCESS_TOKEN when the operator used the
# in-app Google sign-in (see gcpauth.js), otherwise Application Default Credentials from
# `gcloud auth application-default login`.
provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone
}
