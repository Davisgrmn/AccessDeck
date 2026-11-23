# Setup and operations

Local installation and tests are in the [README](../README.md).
Commands below assume the default private PostgreSQL database.

## First EC2 setup

Create an **Ubuntu 24.04** instance (x86_64 or ARM64) with a public address,
persistent EBS storage, and an SSH key. Allow TCP **22 from your IP** and public
**80/443** in its security group. Keep application/database ports **3000/54329**
private. Keep the key outside the repository.

**Local Linux/WSL terminal, from the repository root:** follow the README's local
prerequisites and install `openssh-client`, `rsync`, and `curl` if missing. Replace
these values; set them again when opening a new terminal.

```bash
ACCESSDECK_HOST=YOUR_PUBLIC_IP
ACCESSDECK_KEY=/path/to/key.pem
chmod 600 "$ACCESSDECK_KEY"
scp -i "$ACCESSDECK_KEY" -r deploy "ubuntu@$ACCESSDECK_HOST:~/"
ssh -i "$ACCESSDECK_KEY" "ubuntu@$ACCESSDECK_HOST"
```

**EC2 SSH terminal:** install Node.js, PostgreSQL tools, Nginx, and the boot service:

```bash
sudo bash ~/deploy/setup-ec2.sh
exit
```

## Deploy or update

**Local terminal:** commit the intended changes, then run:

```bash
./deploy/deploy.sh -h "$ACCESSDECK_HOST" -i "$ACCESSDECK_KEY"
```

This checks/builds the current working files, uploads them, and restarts the app.
It preserves `/opt/accessdeck/.env` and `.local/`, including existing accounts and
usage. Open `http://YOUR_PUBLIC_IP/` after the first deployment. Use this deployment
command for later updates; rerunning the initial setup replaces the Nginx configuration.

## Configuration and accounts

On EC2, code lives in `/opt/accessdeck`; private data is in `.local/postgres` and
generated credentials are in `.env`. See [.env.example](../.env.example) for variables.
The `accessdeck` service starts both Express and its private PostgreSQL cluster.
Defaults are `127.0.0.1:3000` for the app and port `54329` for PostgreSQL.
Use `sudoedit /opt/accessdeck/.env` for configuration changes, then restart the service.
Changing the app's host/port also requires matching systemd and Nginx settings.

Customers register on the website. To provision a manager while the app is running,
use the **EC2 SSH terminal**:

```bash
cd /opt/accessdeck
sudo -u accessdeck /usr/local/bin/npm run manager:create
```

## Health, logs, and reboot checks

**EC2 SSH terminal:**

```bash
sudo systemctl status accessdeck nginx --no-pager
sudo journalctl -u accessdeck -n 50 --no-pager
curl --fail http://127.0.0.1:3000/api/health
sudo systemctl restart accessdeck
```

Health should report `ok` and `connected`. PostgreSQL logs are at
`/opt/accessdeck/.local/postgres.log`; Nginx logs are in `/var/log/nginx/`.
If internal health works but public access fails, check Nginx and the security group.

For a clean-install check, deploy to a newly created instance and exercise sign-in,
plan changes, exports, usage, and Events. Repeat after an update to verify data survives.
Then run `sudo reboot`, wait for EC2 to return, and open the public site and
`/api/health` **before reconnecting with SSH**. Verify saved accounts and exports remain.

## Database backup

**EC2 SSH terminal, with the app running:** enter `LOCAL_DATABASE_PASSWORD` from
the private `.env` when [pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)
prompts. Adjust connection arguments if you changed the defaults or use `DATABASE_URL`.

```bash
umask 077
ACCESSDECK_BACKUP=~/accessdeck-$(date -u +%Y%m%dT%H%M%SZ).dump
pg_dump -h 127.0.0.1 -p 54329 -U accessdeck -d accessdeck -W -Fc > "$ACCESSDECK_BACKUP"
pg_restore --list "$ACCESSDECK_BACKUP" > /dev/null
```

Keep backups and `.env` private, store copies off the instance, and keep them out of Git.

## HTTPS

Initial setup serves HTTP. For HTTPS, point a domain you control at the instance,
allow port 443, and edit `/etc/nginx/sites-available/accessdeck` so `server_name`
uses that domain instead of `_`. If UFW is active, run `sudo ufw allow 'Nginx Full'`.
In the **EC2 SSH terminal**, replace `app.example.com` below with your domain:

```bash
sudo nginx -t
sudo systemctl reload nginx
sudo apt-get update
sudo apt-get install -y snapd
sudo snap install --classic certbot
sudo /snap/bin/certbot --nginx -d app.example.com --redirect
sudo /snap/bin/certbot renew --dry-run
```

Follow [Certbot's Nginx guide](https://certbot.eff.org/instructions?ws=nginx&os=snap)
for installation details. Verify `https://app.example.com/` and `/api/health`.
Nginx forwards the HTTPS protocol so the app sets Secure session cookies automatically.
For later deployments, set `ACCESSDECK_HOST` to this domain and SSH to it once to
confirm its host key before running the deployment script.
