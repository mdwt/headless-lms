---
"create-headless-lms": patch
---

New projects use RustFS as the bundled file storage instead of MinIO, whose image was removed from Docker Hub, so that `docker compose up -d` failed. The ports, the credentials and the variables in `.env` are the same, and `@headless-lms/adapter-storage-minio` works with both. The console is at `http://localhost:8007/rustfs/console/`.

To move a project created earlier, stop it with `docker compose down`. In `docker-compose.yml`, replace the `minio` service with this one, and `miniodata:` under `volumes` with `rustfsdata:`:

```yaml
rustfs:
  image: rustfs/rustfs:1.1.0
  environment:
    RUSTFS_ACCESS_KEY: minioadmin
    RUSTFS_SECRET_KEY: minioadmin
    RUSTFS_CORS_ALLOWED_ORIGINS: "*"
  ports:
    - "8006:9000"
    - "8007:9001"
  volumes:
    - rustfsdata:/data
```

RustFS reads the files MinIO stored, but runs as user `10001`. To keep the uploads, copy the volume before you start RustFS. The volumes are named after the project, here `my-lms`:

```bash
docker run --rm -v my-lms_miniodata:/from -v my-lms_rustfsdata:/to postgres:17 \
  sh -c 'cp -a /from/. /to/ && chown -R 10001:10001 /to'
docker compose up -d
```
