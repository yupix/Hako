# Hako

NetBox 風の IT 資産管理。デバイス・VM・コンテナ・リンク・IP を一つに管理し、図で見る。設計は [DESIGN.md](DESIGN.md)。

## 開発

```
docker compose up -d db
cd server && DATABASE_URL=postgres://hako:hako@localhost:5432/hako cargo run
cd web && pnpm install && pnpm dev          # API_URL 既定 http://localhost:8080
cd agent && HAKO_URL=http://localhost:8080 HAKO_TOKEN=<vm の agent_token> cargo run
```

サンプルデータ(5 拠点・約 50 デバイス・約 80 VM・約 400 コンテナ)を投入するには(既存データは全消去):

```
docker compose exec -T db psql -U hako -v ON_ERROR_STOP=1 < server/seed.sql
```

## 本番

```
docker compose up -d --build
```

db, server(:8080), web(:3000) が起動する。agent は各 VM / デバイスで `agent/Dockerfile` から動かす(`/var/run/docker.sock` をマウントし、`HAKO_URL`, `HAKO_TOKEN`, `INTERVAL_SECS` を渡す)。

記憶媒体の S.M.A.R.T. 報告には agent のホストに smartmontools(`smartctl`)が必要。無ければ disks は報告されない(コンテナ報告は続く)。
agent は `sudo` を使わないので、ディスクを読むには root で動かす。

コンテナ外で動くアプリ(バイナリ・systemd サービスなど)は、TCP で待ち受けているプロセスを `ss -Hltnp` で検出し、プロセス名ごとに「名前 (ホスト名)」のアプリとして登録する(ループバックだけで待ち受けるもの、Docker / Kubernetes のコンテナ内、sshd などのシステム系は除く)。ホストのプロセスを見るため、agent をコンテナで動かす場合は `--network host --pid host` を付ける。既存のアプリの「プロセス」欄にプロセス名(例 `postgres`)を入れておくと、新規作成せずそのアプリを更新する。Docker が無いホストでも agent は動き、services と disks だけを報告する。
