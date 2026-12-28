#!/usr/bin/env bash
# Publicação da API no servidor de homologação, a partir de /opt/agente-ia-rh/back.tar.gz.
# Como gerar o pacote e rodar: docs/publicacao.md, seção 4.
# Só troca o back-end: a imagem do front não é compilada nem alterada. Nunca mostra o conteúdo do .env.
set -euo pipefail

export PATH=/usr/local/bin:/usr/bin:/bin
export LC_ALL=C
umask 022

readonly EXPECTED_SERVER=gfl-shf-vm093
readonly BASE_DIR=/opt/agente-ia-rh
readonly PACKAGE="$BASE_DIR/back.tar.gz"
readonly APP_DIR="$BASE_DIR/agente-ia-rh-backend"
# Versão que estava no ar, guardada para a volta
readonly PREVIOUS_DIR="$APP_DIR.anterior"
# Versão substituída que não estava saudável: a .anterior continua sendo a última boa
readonly FAILED_DIR="$APP_DIR.com-falha"
# Só existem durante a publicação
readonly NEW_DIR="$BASE_DIR/.agente-ia-rh-backend.nova"
readonly SWAP_DIR="$BASE_DIR/.agente-ia-rh-backend.troca"
readonly API_IMAGE=agente-rh-api
readonly MIGRATE_IMAGE=agente-rh-migrate
readonly HEALTH_TIMEOUT=300

step='conferências iniciais'
# before-swap: nada mudou; swapped: a pasta foi trocada e a API ainda não; starting: a subida começou
stage=before-swap
package_root=''
commit=''
was_healthy=0
api_image_before=''
migrate_image_before=''

say() { printf '[deploy] %s\n' "$*"; }
fail() {
  say "ERRO: $*" >&2
  exit 1
}
begin() {
  step=$1
  printf '\n'
  say "== $step"
}

image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }

# Pelos rótulos do compose: não lê o .env. oneoff=False deixa de fora os contêineres de docker compose run
api_container() {
  docker ps -aq \
    --filter label=com.docker.compose.project=agente-rh \
    --filter label=com.docker.compose.service=agente-rh-api \
    --filter label=com.docker.compose.oneoff=False | head -n 1
}

api_health() {
  local container
  container=$(api_container)
  if [[ -z "$container" ]]; then
    echo absent
    return
  fi
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container" 2>/dev/null || echo absent
}

# O git archive grava o commit no cabeçalho do tar, nos primeiros 1024 bytes
package_commit() {
  { gzip -dc -- "$PACKAGE" 2>/dev/null || true; } | head -c 1024 | tr -d '\0' \
    | grep -aoE 'comment=[0-9a-f]{40}' | head -n 1 | cut -d= -f2 || true
}

print_rollback() {
  if [[ ! -d "$PREVIOUS_DIR" || -z "$(image_id "$API_IMAGE:anterior")" ]]; then
    say 'Não há versão anterior guardada para voltar.'
    return
  fi
  say 'Para voltar à versão anterior, rode:'
  cat <<EOF

  cd $BASE_DIR && rm -rf $FAILED_DIR && mv $APP_DIR $FAILED_DIR && mv $PREVIOUS_DIR $APP_DIR \\
    && docker tag $API_IMAGE:anterior $API_IMAGE:latest \\
    && cd $APP_DIR && docker compose up -d --no-build --no-deps agente-rh-api

EOF
  say 'A volta não desfaz as mudanças no banco.'
}

show_start_failure() {
  say 'Situação dos contêineres e últimos logs:'
  cd "$APP_DIR"
  docker compose ps -a
  docker compose logs --no-color --tail 30 agente-rh-migrate
  docker compose logs --no-color --tail 80 agente-rh-api
  printf '\n'
  say 'A versão nova NÃO ficou saudável. Nada foi desfeito.'
  print_rollback
}

restore_previous() {
  # Sem a pasta da troca, a original nunca saiu do lugar
  if [[ -d "$SWAP_DIR" ]]; then
    rm -rf -- "$APP_DIR"
    if ! mv -- "$SWAP_DIR" "$APP_DIR"; then
      say "ATENÇÃO: não foi possível devolver a pasta. A anterior está em $SWAP_DIR"
      return
    fi
  fi
  # O build pode ter trocado uma das imagens antes de falhar
  if [[ -n "$api_image_before" ]]; then docker tag "$api_image_before" "$API_IMAGE:latest"; fi
  if [[ -n "$migrate_image_before" ]]; then docker tag "$migrate_image_before" "$MIGRATE_IMAGE:latest"; fi
  say 'A pasta e as imagens anteriores foram devolvidas. Os contêineres não foram alterados.'
}

on_exit() {
  local status=$?
  trap - EXIT
  # Daqui em diante, uma segunda interrupção não pode parar a devolução da pasta
  trap '' INT TERM HUP
  set +e
  cd "$BASE_DIR"
  if ((status != 0)); then
    printf '\n'
    say "A publicação parou na etapa: $step"
    case "$stage" in
      before-swap) say 'A pasta e os contêineres não foram alterados.' ;;
      swapped) restore_previous ;;
      starting) show_start_failure ;;
    esac
  fi
  rm -rf -- "$NEW_DIR"
  exit "$status"
}

check_package() {
  begin 'conferência do pacote'
  [[ -f "$PACKAGE" ]] || fail "não encontrei $PACKAGE"
  gzip -t -- "$PACKAGE" || fail 'o pacote está corrompido: envie de novo'
  commit=$(package_commit)
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] \
    || fail 'o pacote não informa o commit: gere com git archive (docs/publicacao.md, seção 4)'

  rm -rf -- "$NEW_DIR"
  mkdir -- "$NEW_DIR"
  tar -xzf "$PACKAGE" -C "$NEW_DIR" --no-same-owner || fail 'não foi possível abrir o pacote'
  # Aceita os arquivos na raiz ou dentro de uma única pasta (git archive --prefix)
  package_root=$NEW_DIR
  if [[ ! -f "$package_root/package.json" ]]; then
    local entries=("$NEW_DIR"/*)
    if ((${#entries[@]} == 1)) && [[ -d "${entries[0]}" ]]; then package_root=${entries[0]}; fi
  fi

  local file
  for file in package.json package-lock.json docker-compose.yml Dockerfile prisma/schema.prisma scripts/backup.sh src/server.ts; do
    [[ -f "$package_root/$file" ]] || fail "o pacote não é deste projeto: falta $file"
  done
  grep -q '"name": "agente-ia-rh-backend"' "$package_root/package.json" || fail 'o package.json do pacote é de outro projeto'
  grep -qE '^name: agente-rh[[:space:]]*$' "$package_root/docker-compose.yml" || fail 'o docker-compose.yml do pacote é de outro projeto'
  [[ ! -e "$package_root/.env" ]] || fail 'o pacote tem um .env: gere de novo com git archive, que não o inclui'
  say "Pacote íntegro. Commit: $commit"
}

tag_previous_images() {
  begin 'marcação da imagem anterior'
  api_image_before=$(image_id "$API_IMAGE:latest")
  migrate_image_before=$(image_id "$MIGRATE_IMAGE:latest")
  if [[ "$(api_health)" == healthy ]]; then
    was_healthy=1
    # A imagem do contêiner no ar, que pode não ser a latest
    docker tag "$(docker inspect -f '{{.Image}}' "$(api_container)")" "$API_IMAGE:anterior"
    say "$API_IMAGE:anterior é a versão que está no ar."
  else
    say "A API atual não está saudável: $API_IMAGE:anterior não muda, para continuar na última versão boa."
  fi
}

swap_directory() {
  begin 'troca da pasta'
  # Antes da troca: a pasta nova já entra com o .env, com o mesmo dono e a mesma permissão
  cp -p -- "$APP_DIR/.env" "$package_root/.env"
  stage=swapped
  mv -- "$APP_DIR" "$SWAP_DIR"
  mv -- "$package_root" "$APP_DIR"
  say 'Pasta trocada, com o .env mantido.'

  # Um docker-compose.override.yml, por exemplo, deixaria de valer sem ninguém perceber
  local entry name
  for entry in "$SWAP_DIR"/* "$SWAP_DIR"/.[!.]*; do
    name=${entry##*/}
    if [[ -e "$entry" && ! -e "$APP_DIR/$name" ]]; then say "AVISO: não está na versão nova: $name"; fi
  done
}

build_images() {
  begin 'validação do compose'
  cd "$APP_DIR"
  # A mensagem de erro do compose pode citar uma linha do .env: não aparece aqui
  docker compose config -q >/dev/null 2>&1 \
    || fail 'configuração inválida. Confira as variáveis do .env (docs/publicacao.md, seção 2)'
  say 'Configuração válida.'

  begin 'build'
  docker compose build agente-rh-migrate agente-rh-api
}

start_containers() {
  begin 'subida'
  local kept_dir=$FAILED_DIR
  if ((was_healthy)); then kept_dir=$PREVIOUS_DIR; fi
  rm -rf -- "$kept_dir"
  stage=starting
  mv -- "$SWAP_DIR" "$kept_dir"
  docker compose up -d --no-build
}

wait_until_healthy() {
  begin 'espera pela API'
  say "Aguardando até $((HEALTH_TIMEOUT / 60)) minutos."
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) restarts
  while ((SECONDS < deadline)); do
    case "$(api_health)" in
      healthy)
        say 'API saudável.'
        return
        ;;
      unhealthy) fail 'a API respondeu com falha' ;;
    esac
    restarts=$(docker inspect -f '{{.RestartCount}}' "$(api_container)" 2>/dev/null || echo 0)
    if ((restarts >= 3)); then fail 'a API está reiniciando sem parar'; fi
    sleep 5
  done
  fail 'a API não ficou saudável a tempo'
}

main() {
  local server
  server=$(hostname)
  # Aceita o nome completo (gfl-shf-vm093.dominio), sem diferença de maiúsculas
  local short_name=${server%%.*}
  [[ "${short_name,,}" == "$EXPECTED_SERVER" ]] \
    || fail "este script só roda em $EXPECTED_SERVER. Este servidor é: $server. Nada foi feito."
  (($# == 0)) || fail 'este script não aceita opções'

  # Sai da pasta que vai ser trocada, se for o caso
  cd "$BASE_DIR"
  exec 9>"$BASE_DIR/.deploy.lock"
  flock -n 9 || fail 'outra publicação está em andamento'
  [[ ! -e "$SWAP_DIR" ]] \
    || fail "uma publicação foi interrompida no meio: a pasta anterior está em $SWAP_DIR. Confira e devolva antes de repetir"
  [[ -d "$APP_DIR" ]] || fail "não encontrei $APP_DIR"
  [[ -f "$APP_DIR/.env" ]] || fail "não encontrei o .env em $APP_DIR"
  trap on_exit EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
  say "Servidor: $server"

  check_package

  begin 'backup do banco'
  bash "$APP_DIR/scripts/backup.sh"

  tag_previous_images
  swap_directory
  build_images
  start_containers
  wait_until_healthy

  begin 'resumo'
  say "No ar: commit $commit"
  say "Imagem anterior: $API_IMAGE:anterior"
  if ((was_healthy)); then
    say "Pasta anterior: $PREVIOUS_DIR"
  else
    say "Pasta substituída, que não estava saudável: $FAILED_DIR"
  fi
  say "Tempo: $((SECONDS / 60)) min $((SECONDS % 60)) s"
  say "Se o seu terminal estava dentro da pasta, entre de novo: cd $APP_DIR"
}

# Na mesma linha: o bash lê o arquivo aos poucos, e assim nada mais é lido depois que a pasta muda de lugar
main "$@"; exit
