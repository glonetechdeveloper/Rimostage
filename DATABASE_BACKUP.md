# Rimostage — Database Backup & Recovery Guide

This document outlines backup, export, and restoration procedures for the Rimostage production Supabase PostgreSQL database.

---

## 1. Automated Backups (Supabase Native)

Supabase provides automated daily backups:
- **Pro Tier**: Daily backups with 7-day retention and Point-in-Time Recovery (PITR) enabling rollback to any specific second.
- **Access**: In the Supabase Dashboard, navigate to **Project Settings** -> **Database** -> **Backups**.

---

## 2. Manual Backup via `pg_dump`

You can perform an instant full snapshot of your database schema and data using `pg_dump`.

### Prerequisites
Obtain your database connection string from **Project Settings** -> **Database** -> **Connection string** (URI).

```bash
# Export full database schema and data to a timestamped compressed file
pg_dump "postgresql://postgres:[YOUR-PASSWORD]@db.[YOUR-PROJECT-REF].supabase.co:5432/postgres" \
  -F c -b -v -f "rimostage_backup_$(date +%Y%m%d_%H%M%S).dump"
```

### Export Schema Only
```bash
pg_dump "postgresql://postgres:[YOUR-PASSWORD]@db.[YOUR-PROJECT-REF].supabase.co:5432/postgres" \
  --schema-only -f "rimostage_schema_$(date +%Y%m%d).sql"
```

### Export Data Only
```bash
pg_dump "postgresql://postgres:[YOUR-PASSWORD]@db.[YOUR-PROJECT-REF].supabase.co:5432/postgres" \
  --data-only --exclude-table-data="auth.*" -f "rimostage_data_$(date +%Y%m%d).sql"
```

---

## 3. Automated Daily Backup Script (Cron / VPS)

Create `/usr/local/bin/backup-rimostage.sh`:

```bash
#!/bin/bash
BACKUP_DIR="/var/backups/rimostage"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
DB_URL="postgresql://postgres:YOUR_PASSWORD@db.YOUR_REF.supabase.co:5432/postgres"

mkdir -p "$BACKUP_DIR"

# Dump and gzip
pg_dump "$DB_URL" -F p | gzip > "$BACKUP_DIR/rimostage_$TIMESTAMP.sql.gz"

# Retain only the last 14 days of backups
find "$BACKUP_DIR" -type f -name "*.sql.gz" -mtime +14 -delete

echo "Rimostage database backup completed at $TIMESTAMP"
```

Make executable and register with crontab:
```bash
chmod +x /usr/local/bin/backup-rimostage.sh
crontab -e
# Run daily at 02:00 AM UTC
0 2 * * * /usr/local/bin/backup-rimostage.sh >> /var/log/rimostage_backup.log 2>&1
```

---

## 4. Disaster Recovery & Restoration

To restore a backup into a fresh Supabase database:

```bash
# Restore from custom format (.dump)
pg_restore -v --clean --no-acl --no-owner \
  -d "postgresql://postgres:[PASSWORD]@db.[NEW-PROJECT-REF].supabase.co:5432/postgres" \
  rimostage_backup_20261122.dump

# Or restore from compressed SQL file
gunzip -c rimostage_20261122.sql.gz | psql "postgresql://postgres:[PASSWORD]@db.[NEW-PROJECT-REF].supabase.co:5432/postgres"
```
