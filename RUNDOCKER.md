## Docker

Run the application with Docker Compose:

```bash
docker compose up --build
```

The application will be available at:

```
http://127.0.0.1:4000
```

### What this provides

- Single-container deployment (the server serves the built frontend)
- Persistent SQLite database and backups via a Docker volume (`server/data`)
- Persistent application configuration via `.env`
- Local-only port binding (`127.0.0.1:4000:4000`)
- Automatic dependency installation, frontend build, database initialization, and server startup

### Stop the application

```bash
docker compose down
```

The database and backups are preserved across container recreation.