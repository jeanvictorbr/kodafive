#!/usr/bin/env bash
# Renderiza as peças da identidade com o Chrome headless. Uso: bash design/render.sh [filtro]
cd "$(dirname "$0")/.."
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
HTML="file:///$(pwd -W 2>/dev/null || pwd)/design/identidade.html"
r() { # peca largura altura saida
  [ -n "$FILTRO" ] && [[ "$1" != *"$FILTRO"* ]] && return
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --default-background-color=00000000 \
    --window-size=$2,$3 --screenshot="$(pwd -W)/$4" "$HTML?p=$1" >/dev/null 2>&1 && echo "ok $4"
}
FILTRO="$1"
r avatar 1024 1024 assets/logo/avatar.png
r icone 512 512 assets/logo/kodafive-icone.png
r logo 1400 420 assets/logo/kodafive-logo.png
r perfil 1360 480 assets/logo/banner-perfil.png
r selo-rede 512 512 assets/logo/rede-selo.png
for m in qg rh ponto farm plantao tribunal rede xp promocao tags faq aliancas alerta expurgo sugestoes boletim saude organo vip dev; do
  r banner-$m 1500 450 assets/banners/$m.png
done
for e in qg rh ponto farm plantao tribunal rede xp promocao tags faq aliancas alerta expurgo sugestoes boletim saude organo vip dev voltar editar publicar ranking relogio alvo adicionar remover atualizar ok erro canal cargo; do
  r emoji-$e 128 128 assets/emoji/$e.png
done
