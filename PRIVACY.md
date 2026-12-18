# Privacy Policy — Corelight Quick Deploy

_Last updated: December 8, 2026_

Corelight Quick Deploy runs entirely on your own computer. It does not collect, track, or send any personal data or usage data to the developer or to any third party. There are no analytics, no telemetry, no advertising, and no accounts with the developer.

## What the app connects to

The app only makes the network connections needed to deploy what you ask it to:

- **Your cloud provider (Microsoft Azure or AWS).** When you sign in, the app talks to Microsoft's or Amazon's sign-in and management services to create, check, and later remove the resources you choose to deploy, in your own cloud account.
- **The virtual machines it creates for you.** The app connects to them over SSH to install and configure Corelight Fleet Manager and sensors.
- **Your Fleet Manager.** If you pair sensors to an existing Fleet Manager, the app connects to the address you enter, using the credentials you provide.
- **Corelight and HashiCorp download servers.** The VMs download Corelight software using the repository tokens you enter, and Terraform downloads its cloud provider plugins.
- **api.ipify.org.** Used once to look up your computer's public IP address, so the firewall rules it creates allow SSH only from your address.

## Credentials and files stored on your computer

Each deployment gets its own folder on your computer. Because tearing a deployment down later needs the same access that created it, that folder keeps:

- the deployment's Terraform state (the record of what was created),
- the cloud credentials used for that deployment,
- the Fleet certificate (PEM) and sensor license you uploaded, and the repository tokens you entered,
- the SSH key generated for the deployment's VMs.

These files never leave your computer except to the services listed above, for the purpose of that deployment. **After you tear a deployment down, you can delete its folder.**

Where the folder lives:
- **Microsoft Store version (Windows):** `Documents\Corelight Quick Deploy\runs`
- **Other Windows installs:** `%APPDATA%\corelightquickdeploy\runs`
- **macOS:** `~/Library/Application Support/corelightquickdeploy/runs`

## Contact

Questions about this policy: open an issue at https://github.com/zeekallab/CorelightQuickDeploy/issues
