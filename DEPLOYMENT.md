# Rimostage — Production Deployment Guide

This guide details deploying the Rimostage platform (Node.js/Express backend + vanilla HTML/CSS/JS frontend) to production with custom domains, SSL certificates, production databases, and live payment processing.

---

## 1. Architecture Overview

```
[ Client Browser / PWA ]
          │ (HTTPS / WSS)
          ▼
   [ Cloudflare / Reverse Proxy ]
          │
    ┌─────┴─────────────────────────┐
    ▼                               ▼
[ Express Server (Port 3030) ]   [ Third-Party Cloud Services ]
  ├── Static Files (/public)       ├── Supabase (PostgreSQL & Auth)
  ├── REST APIs (/api/*)           ├── LiveKit Cloud (WebRTC SFU)
  ├── Rate Limiter & Helmet        ├── Mux (HLS Video & Direct Upload)
  └── Email Scheduler              └── Paystack (NGN Payment Gateway)
```

---

## 2. Option A: Deploy to Render (Recommended for Simplicity)

1. **Create Web Service**:
   - Link your GitHub repository in the [Render Dashboard](https://dashboard.render.com).
   - Select **Web Service**.
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Plan**: Free or Starter ($7/mo)
2. **Configure Environment Variables**:
   Add all keys from `.env.example`:
   - `PORT`: `3030`
   - `NODE_ENV`: `production`
   - `SUPABASE_URL`: Your production Supabase project URL
   - `SUPABASE_ANON_KEY`: Your production Supabase anon key
   - `SUPABASE_SERVICE_ROLE_KEY`: Your production Supabase service role key
   - `LIVEKIT_API_KEY`: Production LiveKit API key
   - `LIVEKIT_API_SECRET`: Production LiveKit secret
   - `LIVEKIT_URL`: `wss://your-project.livekit.cloud`
   - `MUX_TOKEN_ID`: Production Mux token ID
   - `MUX_TOKEN_SECRET`: Production Mux token secret
   - `MUX_SIGNING_KEY_ID`: Production Mux signing key ID
   - `MUX_SIGNING_KEY_PRIVATE`: Production Mux private key (PEM format with `\n`)
   - `MUX_WEBHOOK_SECRET`: Production Mux webhook secret
   - `PAYSTACK_SECRET_KEY`: Live secret key (`sk_live_...`)
   - `PAYSTACK_PUBLIC_KEY`: Live public key (`pk_live_...`)
   - `RESEND_API_KEY`: Your Resend production key
   - `EMAIL_FROM`: `Rimostage <notifications@yourdomain.com>`
   - `FRONTEND_URL`: `https://yourdomain.com`
3. **Custom Domain**:
   - Go to **Settings** -> **Custom Domains**.
   - Add `yourdomain.com` and `www.yourdomain.com`.
   - Update your DNS provider with the CNAME and A records provided by Render.
   - Render automatically provisions a free Let's Encrypt SSL certificate.

---

## 3. Option B: Deploy to Railway

1. Click **New Project** -> **Deploy from GitHub repo**.
2. Railway detects Node.js and uses `package.json` start script (`node server.js`).
3. Set the variables under the **Variables** tab.
4. Under **Settings** -> **Networking**, generate a Railway domain or attach your custom domain with automatic SSL.

---

## 4. Option C: Deploy to Ubuntu Linux VPS (PM2 + Nginx)

### A. Server Setup
```bash
# 1. Update packages and install Node 20
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx git certbot python3-certbot-nginx

# 2. Install PM2 process manager
sudo npm install -g pm2
```

### B. Clone & Configure Application
```bash
cd /var/www
git clone https://github.com/your-org/rimostage.git
cd rimostage
npm install --production

# Create production .env file
cp .env.example .env
nano .env  # Enter your live production secrets

# Start with PM2
pm2 start server.js --name "rimostage"
pm2 save
pm2 startup
```

### C. Nginx Reverse Proxy Configuration
Create `/etc/nginx/sites-available/rimostage`:
```nginx
server {
    server_name yourdomain.com www.yourdomain.com;

    location / {
        proxy_pass http://localhost:3030;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

Enable site and activate SSL:
```bash
sudo ln -s /etc/nginx/sites-available/rimostage /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

# Issue free Let's Encrypt SSL
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com
```

---

## 5. Paystack Live Mode Migration Checklist

When transitioning from Paystack Test Mode to Live Mode:

1. **Business Verification**:
   - Complete corporate registration (CAC) or starter business profile on [dashboard.paystack.com](https://dashboard.paystack.com).
   - Link an active Nigerian business bank account (NGN) for automated settlement payouts.
2. **Switch Keys in Environment**:
   - Replace `PAYSTACK_SECRET_KEY` (`sk_test_...`) with `sk_live_...`.
   - Replace `PAYSTACK_PUBLIC_KEY` (`pk_test_...`) with `pk_live_...`.
3. **Configure Live Webhooks**:
   - In Paystack Dashboard -> **Settings** -> **API Configuration & Webhooks**:
   - Set **Live Webhook URL** to:
     `https://yourdomain.com/api/webhooks/paystack`
   - Confirm your server responds `200 OK` to test webhook events.
4. **End-to-End Verification**:
   - Process a real ₦100 test payment using a live Nigerian debit card.
   - Verify access grant is created, receipt email is delivered, and revenue reflects on Host Dashboard.

---

## 6. Supabase Production Migration

1. Create a dedicated **Production Project** in the Supabase Dashboard.
2. In the Supabase SQL Editor, run all migrations sequentially:
   - `supabase/migrations/20261121000000_initial_schema.sql`
   - `supabase/migrations/20261121000001_phase3_recordings.sql`
   - `supabase/migrations/20261121000002_phase4_payments_access.sql`
   - `supabase/migrations/20261121000003_phase5_launch.sql`
3. Under **Authentication** -> **URL Configuration**:
   - Set **Site URL** to `https://yourdomain.com`.
   - Add `https://yourdomain.com/*` to **Redirect URLs**.
