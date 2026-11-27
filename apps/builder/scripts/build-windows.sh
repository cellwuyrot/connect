#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# BUILDS: сборка установщика Windows на сервере с Linux.
#
# Запускается агентом (apps/builder), переменные те же, что у Android-сборки.
#
# Linux собирает заглушку вместо Windows WASAPI-модуля. Упаковка Windows
# заблокирована до появления настоящей Windows-сборки модуля и подписи.
# Нельзя отключать защиту ради получения неисправного установщика.
#
# ── Что должно стоять на машине ──────────────────────────────────────────────
#
#   * Node 22.12+
#   * wine64 (apt install wine64) — только для цели Windows
#
# Кэш electron-builder (~/.cache/electron, ~/.cache/electron-builder) при первой
# сборке скачивает около 300 МБ. Это разово, дальше берётся из кэша.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

REF="${TRIOZ_REF:-main}"
REPO="${TRIOZ_BUILD_REPO:?не задан каталог сборки}"
OUT="${TRIOZ_ARTIFACT_DIR:?не задано хранилище загрузок}"
# Fail before checkout/reset and before publication if either address is absent.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
node "$SCRIPT_DIR/../../desktop/scripts/check-build-node.cjs"
node "$SCRIPT_DIR/../../desktop/scripts/build-config.cjs"

echo "── Сборка Windows: ветка $REF"

if [[ ! -d "$REPO/.git" ]]; then
  echo "ОШИБКА: $REPO не является клоном репозитория."
  exit 1
fi
if [[ -f "$REPO/apps/web/.env" ]]; then
  echo "ОШИБКА: похоже, это рабочий каталог приложения — сборка должна идти в отдельном клоне."
  exit 1
fi

command -v wine64 >/dev/null || command -v wine >/dev/null || {
  echo "ОШИБКА: не найден wine. Установите: apt install -y wine64"
  exit 1
}

cd "$REPO"
git fetch --prune origin
git checkout --detach "origin/$REF" 2>/dev/null || git checkout --detach "$REF"
git reset --hard
git clean -fdx apps/desktop
echo "── Код: $(git rev-parse --short HEAD)"

VERSION=$(node -p "require('./apps/desktop/package.json').version")
echo "TRIOZ_VERSION=$VERSION"

# Зависимости всего монорепозитория: десктоп берёт @trioz/shared из workspace.
nice -n 15 ionice -c3 npm ci

cd apps/desktop

# FIX-ICON: без npm run build (который включает npm run icons / prepare-icons.mjs)
# иконки build/icon.ico и resources/icon.png не появляются, и установщик
# собирается без иконки. Запускаем сборку явно — она идемпотентна.
npm run build

# --publish never: файлы кладём мы сами, никуда их выкладывать не надо.
nice -n 15 ionice -c3 npx electron-builder --win --publish never

# Используем общий проверяющий и ограниченный платформой издатель.
DESKTOP_RELEASE_DIR="$PWD/release" DESKTOP_DOWNLOAD_DIR="$OUT" \
  node "$REPO/scripts/publish-desktop.mjs" --clean --agent
