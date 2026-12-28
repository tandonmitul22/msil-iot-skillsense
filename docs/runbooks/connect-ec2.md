# Connect to the dev EC2

The dev box has no public IP and no internet. You reach it by SSH through the
EC2 Instance Connect Endpoint (EICE). The AWS CLI opens the tunnel; `ssh` and `scp` ride on it.

| Item | Value |
|---|---|
| Instance | `i-0e894e7f7cc81f8c1` (t4g.small, ARM64, 1.5 GB RAM, RHEL 10) |
| Region / account | `ap-south-1` / DE-OPX1-SANDBOX |
| Endpoint | `eice-0c5cdf59d24e447a0` |
| AWS CLI profile | `skillsense` |
| Key file | `D:\keys\msil-iot-sandbox.pem` |
| User | `ec2-user` (has sudo) |

## 1. One-time setup on your Windows PC

1. Install AWS CLI v2 and check: `aws --version` (must be 2.12 or newer for `open-tunnel`).
2. Check the OpenSSH client: `ssh -V`. If missing: Settings > Apps > Optional features > OpenSSH Client.
3. Lock down the key file, or OpenSSH refuses it with `UNPROTECTED PRIVATE KEY FILE`:

   ```powershell
   icacls D:\keys\msil-iot-sandbox.pem /inheritance:r
   icacls D:\keys\msil-iot-sandbox.pem /grant:r "$($env:USERNAME):(R)"
   ```

4. Optional: add a short name to `C:\Users\<you>\.ssh\config`:

   ```
   Host skillsense-dev
     HostName i-0e894e7f7cc81f8c1
     User ec2-user
     IdentityFile D:\keys\msil-iot-sandbox.pem
     ProxyCommand aws ec2-instance-connect open-tunnel --instance-id i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1
     ServerAliveInterval 30
   ```

   Then `ssh skillsense-dev` and `scp file skillsense-dev:` work.

## 2. Every session

1. Sign in to AWS: `aws sso login --profile skillsense`
   (or however the `skillsense` profile gets credentials). Check: `aws sts get-caller-identity --profile skillsense`.
2. Start the instance if the 20:00 auto-stop turned it off:
   `aws ec2 start-instances --instance-ids i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1`,
   then wait about 2 minutes.
3. Connect:

   ```powershell
   ssh -i D:\keys\msil-iot-sandbox.pem -o ProxyCommand="aws ec2-instance-connect open-tunnel --instance-id i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1" ec2-user@i-0e894e7f7cc81f8c1
   ```

4. Copy files with `deploy\offline\push-to-ec2.ps1` (bundles) or `scp` with the same `-i` and `-o ProxyCommand=...`.

## 3. Commands on the box

- Most work needs root: `sudo -i`.
- `sudo` on RHEL does not search `/usr/local/bin`, where k3s, kubectl and helm live. Use `sudo -i`
  or full paths: `sudo /usr/local/bin/kubectl get pods -A`.
- Logs from the install scripts: `/var/log/skillsense/`.

## 4. See the app from your PC

k3s publishes Traefik on the node's ports 80 and 443. Forward one to your PC:

```powershell
ssh -i D:\keys\msil-iot-sandbox.pem -o ProxyCommand="aws ec2-instance-connect open-tunnel --instance-id i-0e894e7f7cc81f8c1 --profile skillsense --region ap-south-1" -N -L 8443:localhost:443 ec2-user@i-0e894e7f7cc81f8c1
```

Open `https://localhost:8443`. The first install uses a self-signed certificate for `skillsense-dev`,
so the browser warns once; accept it for dev. If `deploy/values-ec2.yaml` sets an ingress hostname, add that name
with `127.0.0.1` to `C:\Windows\System32\drivers\etc\hosts` and open `https://<hostname>:8443`.

## 5. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Unable to locate credentials` / `ExpiredToken` | Sign in again (step 2.1). |
| `open-tunnel` hangs, then `Connection closed` | The instance is stopped, or its security group has no inbound TCP 22 from the EICE security group. |
| `Permission denied (publickey)` | Wrong key or user. The user is `ec2-user`. |
| `UNPROTECTED PRIVATE KEY FILE` | Run the `icacls` lines in step 1.3. |
| Session drops after about 1 hour | EICE tunnels last at most 1 hour. Reconnect. Long jobs: start them with `sudo systemd-run --unit=<name> <command>` and follow with `journalctl -fu <name>`, so they survive the drop. |
| `Host key verification failed` after a rebuild | The instance was replaced. Remove the old line: `ssh-keygen -R i-0e894e7f7cc81f8c1`. |
