# Publish FRUIT ERP on Render

This guide deploys the app with [Render](https://render.com). Render runs the Node.js server and gives you a managed PostgreSQL database. The server also serves the web app, so you get one public link.

Files used by Render:

- `Dockerfile` builds the server and web app into one container.
- `render.yaml` defines the web service, the PostgreSQL database, and the environment variables.
- `server/prisma/bootstrap.ts` creates the first Owner account and empty settings. It does not load demo users or demo data.
- The container runs database migrations, then the Owner setup, then the server on every start.

## What you need

- A GitHub account. This project is in the private repository `https://github.com/sonuchoudharymay10-maker/fruit-erp-live`.
- A Render account at [dashboard.render.com/register](https://dashboard.render.com/register). Sign up with GitHub and allow Render to read the `fruit-erp-live` repository. This lets Render pull the code and deploy it.
- For the free plan: **no credit card is needed**.
- For a permanent business site: a credit card is needed for paid plans. Paid web services start at about **$7 per month**, plus the paid PostgreSQL plan and any disk you add. Check current prices on Render.

Free plan limits:

- The web service sleeps after 15 minutes without traffic. The first request after sleep takes about one minute.
- Free PostgreSQL has 1 GB storage and **expires after 30 days**. Upgrade it to a paid database before then to keep your data.
- The free plan has no persistent disk. Saved backup files on the server disappear when the service restarts or redeploys. Download important backups to your device from **Backup & Restore**.

## Deploy with the button

1. Click: **https://render.com/deploy?repo=https://github.com/sonuchoudharymay10-maker/fruit-erp-live**
2. Sign in to Render with GitHub, if Render asks.
3. If Render cannot see the repository, install the Render GitHub App for the `fruit-erp-live` repository, then open the link again.
4. Check the Blueprint name (for example, `fruit-erp`) and the region (`singapore`). Click **Apply** or **Deploy Blueprint**.
5. Render asks for `OWNER_PASSWORD`. Enter the new Owner password (see below).
6. Wait for the build and deploy to finish. The first build takes several minutes.
7. Open the service URL shown by Render: `https://<service-name>.onrender.com`.
8. Check `https://<service-name>.onrender.com/api/health`. It must show `{"ok":true,...}`.

If Render does not ask for `OWNER_PASSWORD`, open the web service, go to **Environment**, add `OWNER_PASSWORD`, save, and deploy again. The Owner is created on the first start with both `OWNER_EMAIL` and `OWNER_PASSWORD` set.

## New Owner login

- Email: `owner@fruiterp.local`
- Password: the value you enter for `OWNER_PASSWORD` when Render creates the Blueprint.

Change this password after the first login: click your name in the top-right corner, choose **Change password**, and save a new password. The demo accounts from the local seed do not exist on this deployment.

To use a different owner email, change `OWNER_EMAIL` in `render.yaml` before the first deploy, or edit it in the Render Dashboard before the first deploy. After an Owner exists, the setup step is skipped.

## After deploy

- Set the business name, address, phone, GST details and invoice format in **Settings**.
- Add staff in **Staff & Users** and give each person their own login.
- Create a manual backup in **Backup & Restore** and download it to your device.
- Push future code changes to the `main` branch on GitHub. Render deploys them automatically and runs new migrations on start.

## Optional: keep backups on a paid disk

Free web services cannot attach a disk. On a paid web service:

1. In the Render Dashboard, open the `fruit-erp` web service and change its plan to a paid plan.
2. Add a persistent disk named `fruit-erp-backups`, mount path `/var/data`, size 1 GB.
3. Add the environment variable `BACKUP_DIR=/var/data/backups`.
4. Deploy again.

## Run the same production image locally

```
docker build -t fruit-erp .
docker run --rm -p 4100:10000 \
  -e PORT=10000 \
  -e DATABASE_URL="postgresql://fruit:fruit_erp_local@host.docker.internal:5436/fruit_erp?schema=public" \
  -e OWNER_EMAIL="owner@fruiterp.local" \
  -e OWNER_PASSWORD="your-owner-password" \
  fruit-erp
```

Open `http://127.0.0.1:4100`. On Linux, add `--add-host=host.docker.internal:host-gateway` to the `docker run` command.

## Do not do this on the hosted database

- Do not run `npm run db:seed` on Render. It creates demo users with known passwords and demo business records.
- Do not commit `server/.env` or real passwords. `OWNER_PASSWORD` is stored only in Render, not in the repository.
