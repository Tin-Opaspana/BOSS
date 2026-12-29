#!/usr/bin/env bash
# ฉันคือบอส! — รันไฟล์นี้เพื่อเปิดเกม (macOS / Linux)
cd "$(dirname "$0")" || exit 1
export PORT="${PORT:-3000}"

if ! command -v node >/dev/null 2>&1; then
  echo "ไม่พบ Node.js — ติดตั้งจาก https://nodejs.org ก่อน"; exit 1
fi
if [ ! -d node_modules/cloudflared ]; then
  echo "กำลังติดตั้งแพ็กเกจ (ครั้งแรก รวม Cloudflare tunnel)..."
  npm install || { echo "ติดตั้งไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่"; exit 1; }
fi
echo "ลิงก์ให้เพื่อน (https://....trycloudflare.com) จะขึ้นด้านล่างและในล็อบบี้ — เปิดหน้าต่างนี้ค้างไว้ตอนเล่น"
( sleep 2; (command -v open >/dev/null && open "http://localhost:$PORT") || (command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT") ) >/dev/null 2>&1 &
exec node server.js
