#!/usr/bin/env bash
# Backup diário do banco. Roda no servidor, fora dos contêineres, pelo cron do usuário.
# Instalação, teste, agendamento e restauração: docs/publicacao.md, seção 6.
# Não usa senha nem lê o .env: o pg_dump roda dentro do contêiner do banco, pelo acesso local dele.
set -Eeuo pipefail

# O cron roda com um PATH mínimo
export PATH=/usr/local/bin:/usr/bin:/bin
# Ordenação e números iguais em qualquer idioma do servidor
export LC_ALL=C
# Arquivos legíveis só pelo dono
umask 077

readonly BACKUP_DIR=/opt/agente-ia-rh/backup
readonly KEEP_DAYS=30
# Os mais recentes ficam sempre, mesmo que sejam antigos
readonly KEEP_LATEST=3

log() { printf '%s [backup] %s\n' "$(date '+%F %T')" "$*"; }
fail() {
  log "ERROR: $*" >&2
  exit 1
}

partial=''
cleanup() { if [[ -n "$partial" ]]; then rm -f -- "$partial"; fi; }
trap cleanup EXIT
trap 'fail "unexpected error on line $LINENO; no backup was deleted after it"' ERR

mkdir -p -- "$BACKUP_DIR"
chmod 700 -- "$BACKUP_DIR"

# Uma execução por vez
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || fail 'another backup is running'

# Pelos rótulos do compose, e não pelo comando docker compose, que leria o .env
container=$(docker ps -q \
  --filter label=com.docker.compose.project=agente-rh \
  --filter label=com.docker.compose.service=agente-rh-db)
[[ -n "$container" && "$container" != *$'\n'* ]] || fail 'database container is not running'

name="agente-rh-$(date +%F_%H%M%S).sql.gz"
# Nome provisório: um backup pela metade nunca parece pronto
partial="$BACKUP_DIR/.$name.partial"
docker exec "$container" pg_dump -U agente_rh -d agente_rh --clean --if-exists | gzip >"$partial" \
  || fail 'pg_dump failed; previous backups were kept'

# Íntegro: o gzip confere e o pg_dump chegou até o fim
gzip -t -- "$partial" || fail 'the backup file is corrupted; previous backups were kept'
ending=$(gunzip -c -- "$partial" | tail -n 10)
[[ "$ending" == *'PostgreSQL database dump complete'* ]] || fail 'the backup is incomplete; previous backups were kept'

mv -- "$partial" "$BACKUP_DIR/$name"
partial=''
log "created $name ($(stat -c %s -- "$BACKUP_DIR/$name") bytes)"

# Só daqui em diante apaga: do mais novo para o mais antigo, pula os KEEP_LATEST primeiros
cutoff=$(($(date +%s) - KEEP_DAYS * 86400))
deleted=0
while IFS= read -r -d '' entry; do
  modified=${entry%%.*}
  file=${entry#* }
  if ((modified < cutoff)); then
    rm -- "$file"
    deleted=$((deleted + 1))
  fi
done < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'agente-rh-*.sql.gz' -printf '%T@ %p\0' \
  | sort -z -rn | tail -z -n "+$((KEEP_LATEST + 1))")
log "deleted $deleted backup(s) older than $KEEP_DAYS days"
